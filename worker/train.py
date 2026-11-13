"""
QLoRA fine-tuning with Unsloth and TRL.

  sft / distill-output   supervised fine-tuning on the examples' ideal answers
                         (distill-output is the same, on a teacher's answers)
  dpo                    preference tuning on chosen vs. rejected answers

Settings (job config): epochs (3), lr (2e-4; 5e-6 for dpo), lora_r (16),
lora_alpha (2×r), max_seq_len (2048), batch (2), grad_accum (4), beta (0.1).
Writes a LoRA adapter to output/adapter, and with OLLAMA_EXPORT=1 also a
GGUF that it registers with the local Ollama as evalbench-<job id>.
"""

from __future__ import annotations

import os
import subprocess
import sys

from common import Job

job = Job(sys.argv[1])


def main() -> None:
    job.status(status="running", detail="Loading the model", progress=0)
    import torch  # noqa: F401  (fail early with a clear message if missing)
    from unsloth import FastLanguageModel
    from datasets import Dataset
    from transformers import TrainerCallback

    max_len = job.cfg("max_seq_len", 2048)
    r = job.cfg("lora_r", 16)
    epochs = job.cfg("epochs", 3)
    job.log(f"Loading {job.base_model} in 4-bit")
    model, tok = FastLanguageModel.from_pretrained(job.base_model, max_seq_length=max_len, load_in_4bit=True)
    model = FastLanguageModel.get_peft_model(
        model,
        r=r,
        lora_alpha=job.cfg("lora_alpha", r * 2),
        lora_dropout=0,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        use_gradient_checkpointing="unsloth",
        random_state=7,
    )

    class Progress(TrainerCallback):
        def on_log(self, args, state, control, logs=None, **kw):
            if state.max_steps:
                loss = (logs or {}).get("loss")
                job.status(
                    status="running",
                    progress=state.global_step / state.max_steps,
                    detail=f"Step {state.global_step}/{state.max_steps}" + (f" · loss {loss:.3f}" if loss is not None else ""),
                )

    common = dict(
        per_device_train_batch_size=job.cfg("batch", 2),
        gradient_accumulation_steps=job.cfg("grad_accum", 4),
        num_train_epochs=epochs,
        logging_steps=1,
        optim="adamw_8bit",
        lr_scheduler_type="linear",
        warmup_ratio=0.05,
        output_dir=str(job.out / "checkpoints"),
        save_strategy="no",
        report_to=[],
        seed=7,
    )

    if job.method == "dpo":
        from trl import DPOConfig, DPOTrainer

        rows = []
        for e in job.examples("train"):
            msgs = e["input"]["messages"]
            rows.append(
                {
                    "prompt": tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True),
                    "chosen": e["preferred_output"][0]["content"],
                    "rejected": e["non_preferred_output"][0]["content"],
                }
            )
        if not rows:
            job.fail("No preference pairs: DPO needs examples with a rejected answer.")
        job.log(f"DPO on {len(rows)} pairs, {epochs} epochs")
        trainer = DPOTrainer(
            model=model,
            ref_model=None,
            processing_class=tok,
            train_dataset=Dataset.from_list(rows),
            args=DPOConfig(learning_rate=job.cfg("lr", 5e-6), beta=job.cfg("beta", 0.1), max_length=max_len, **common),
            callbacks=[Progress()],
        )
    else:
        from trl import SFTConfig, SFTTrainer

        texts = [tok.apply_chat_template(e["messages"], tokenize=False) for e in job.examples("train")]
        job.log(f"Supervised fine-tuning on {len(texts)} examples, {epochs} epochs")
        trainer = SFTTrainer(
            model=model,
            processing_class=tok,
            train_dataset=Dataset.from_list([{"text": t} for t in texts]),
            args=SFTConfig(learning_rate=job.cfg("lr", 2e-4), dataset_text_field="text", max_length=max_len, **common),
            callbacks=[Progress()],
        )

    trainer.train()
    adapter = job.out / "adapter"
    model.save_pretrained(str(adapter))
    tok.save_pretrained(str(adapter))
    job.log(f"Saved the LoRA adapter to {adapter}")
    result = {"adapter_path": str(adapter)}

    if os.environ.get("OLLAMA_EXPORT") == "1":
        job.status(detail="Exporting to Ollama", progress=1)
        gguf = job.out / "gguf"
        model.save_pretrained_gguf(str(gguf), tok, quantization_method="q4_k_m")
        files = sorted(gguf.glob("*.gguf"))
        if files:
            name = f"evalbench-{job.spec['job_id']}".lower()
            (gguf / "Modelfile").write_text(f"FROM {files[-1].resolve()}\n", encoding="utf-8")
            subprocess.run(["ollama", "create", name, "-f", str(gguf / "Modelfile")], check=True)
            result["ollama_model"] = name
            job.log(f"Registered with Ollama as {name}")

    job.status(status="succeeded", progress=1, detail="Done", result=result)


try:
    main()
except SystemExit:
    raise
except BaseException as e:  # noqa: BLE001
    job.fail(e)
