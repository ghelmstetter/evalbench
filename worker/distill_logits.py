"""
Logit distillation that fits in a small GPU.

The student learns the teacher's whole probability distribution over next
tokens, not just its final answer. Teacher and student never share the GPU:

  1. Load the teacher in 4-bit, run every training example through it, and
     save its top-k next-token probabilities at each answer position to disk.
  2. Free the teacher, load the student with LoRA, and train it on a mix of
     KL divergence to those saved distributions and ordinary cross-entropy.

Teacher and student must share a tokenizer (same family, such as
Qwen2.5-7B-Instruct teaching Qwen2.5-1.5B-Instruct).

Settings (job config): teacher (Hugging Face ID, required), top_k (20),
temperature (2.0), alpha (0.7: weight of the distillation loss), epochs (2),
lr (1e-4), lora_r (16), max_seq_len (1024), grad_accum (8).
"""

from __future__ import annotations

import gc
import sys

from common import Job

job = Job(sys.argv[1])


def answer_mask(tok, messages, max_len):
    """Token IDs for the whole conversation, and which positions belong to the final answer."""
    full = tok.apply_chat_template(messages, tokenize=True, return_tensors=None)
    prompt = tok.apply_chat_template(messages[:-1], tokenize=True, add_generation_prompt=True, return_tensors=None)
    full = full[:max_len]
    mask = [0] * min(len(prompt), len(full)) + [1] * max(0, len(full) - len(prompt))
    return full, mask


def main() -> None:
    import torch
    import torch.nn.functional as F
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    teacher_id = job.config.get("teacher")
    if not teacher_id:
        job.fail("Set a teacher model (Hugging Face ID) in the job settings.")
    k = job.cfg("top_k", 20)
    temp = job.cfg("temperature", 2.0)
    alpha = job.cfg("alpha", 0.7)
    max_len = job.cfg("max_seq_len", 1024)
    rows = job.examples("train")
    cache = job.out / "teacher_topk.pt"

    # Phase 1: the teacher's distributions, saved to disk.
    job.status(status="running", detail=f"Loading the teacher {teacher_id}", progress=0)
    ttok = AutoTokenizer.from_pretrained(teacher_id)
    teacher = AutoModelForCausalLM.from_pretrained(teacher_id, quantization_config=BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_compute_dtype=torch.bfloat16), device_map="auto")
    teacher.eval()
    saved = []
    with torch.no_grad():
        for i, e in enumerate(rows):
            ids, mask = answer_mask(ttok, e["messages"], max_len)
            logits = teacher(torch.tensor([ids], device=teacher.device)).logits[0, :-1].float()
            pos = [p for p in range(len(ids) - 1) if mask[p + 1]]
            probs = F.softmax(logits[pos] / temp, dim=-1)
            vals, idx = probs.topk(k, dim=-1)
            saved.append({"ids": ids, "pos": pos, "vals": vals.half().cpu(), "idx": idx.int().cpu()})
            job.status(progress=0.4 * (i + 1) / len(rows), detail=f"Teacher pass {i + 1}/{len(rows)}")
    torch.save(saved, cache)
    del teacher
    gc.collect()
    torch.cuda.empty_cache()
    job.log(f"Saved the teacher's top-{k} probabilities for {len(rows)} examples; freed the teacher")

    # Phase 2: train the student.
    from unsloth import FastLanguageModel

    job.status(detail=f"Loading the student {job.base_model}")
    model, tok = FastLanguageModel.from_pretrained(job.base_model, max_seq_length=max_len, load_in_4bit=True)
    if tok.get_vocab() != ttok.get_vocab():
        job.fail("The teacher and student use different tokenizers. Pick two models from the same family.")
    r = job.cfg("lora_r", 16)
    model = FastLanguageModel.get_peft_model(model, r=r, lora_alpha=r * 2, lora_dropout=0, target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"], use_gradient_checkpointing="unsloth")
    FastLanguageModel.for_training(model)
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=job.cfg("lr", 1e-4))
    accum = job.cfg("grad_accum", 8)
    epochs = job.cfg("epochs", 2)
    total = epochs * len(saved)
    step = 0
    for ep in range(epochs):
        for s in saved:
            ids = torch.tensor([s["ids"]], device=model.device)
            logits = model(ids).logits[0, :-1].float()
            pos = torch.tensor(s["pos"], device=model.device)
            student = F.log_softmax(logits[pos] / temp, dim=-1)
            idx = s["idx"].to(model.device).long()
            tprobs = s["vals"].to(model.device).float()
            tprobs = tprobs / tprobs.sum(-1, keepdim=True)
            kd = -(tprobs * student.gather(-1, idx)).sum(-1).mean() * temp * temp
            ce = F.cross_entropy(logits[pos], ids[0, 1:][pos])
            loss = (alpha * kd + (1 - alpha) * ce) / accum
            loss.backward()
            step += 1
            if step % accum == 0 or step == total:
                opt.step()
                opt.zero_grad()
            job.status(progress=0.4 + 0.6 * step / total, detail=f"Epoch {ep + 1}/{epochs} · step {step}/{total} · loss {loss.item() * accum:.3f}")

    adapter = job.out / "adapter"
    model.save_pretrained(str(adapter))
    tok.save_pretrained(str(adapter))
    job.log(f"Saved the distilled student's LoRA adapter to {adapter}")
    job.status(status="succeeded", progress=1, detail="Done", result={"adapter_path": str(adapter)})


try:
    main()
except SystemExit:
    raise
except BaseException as e:  # noqa: BLE001
    job.fail(e)
