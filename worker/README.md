# Evalbench training worker

A small server that runs fine-tuning and distillation jobs on a GPU. Evalbench sends it jobs, polls their progress and cancels them; the worker trains one job at a time and enforces each job's time limit itself.

The same code runs on **a GPU machine at home** and on a **cloud GPU** (Modal, or any machine with Docker and an NVIDIA GPU).

| Method | What it does | Fits in 8 GB |
|---|---|---|
| `sft` | QLoRA fine-tune on your examples' ideal answers | 1–3B comfortably; 7–8B with short examples |
| `distill-output` | The same, on answers a teacher model wrote | same |
| `dpo` | Preference tuning: your answer over the rejected one | 1–3B |
| `distill-logits` | The student learns the teacher's full next-token probabilities | 7B teacher → 1.5B student (the teacher runs first and is unloaded) |

## Try it without a GPU

The dry-run trainer pretends to train for 15 seconds. It checks that Evalbench and the worker can talk.

```bash
pip install -r requirements.txt
TRAINER=dry-run WORKER_TOKEN=pick-a-secret uvicorn server:app --port 8800
```

In Evalbench's `.env.local`:

```bash
EVALBENCH_WORKER_URL=http://localhost:8800
EVALBENCH_WORKER_TOKEN=pick-a-secret
```

## A GPU machine at home (8 GB or more)

1. Install the latest NVIDIA driver for Windows.
2. Install Docker Desktop with the WSL 2 backend. GPU support is included; check with `docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi`.
3. Build and run the worker (from this folder):

   ```bash
   docker build -t evalbench-worker .
   docker run -d --name evalbench-worker --gpus all -p 8800:8800 -e WORKER_TOKEN=pick-a-secret -v evalbench-runs:/runs --restart unless-stopped evalbench-worker
   ```

4. Where Evalbench runs, set `EVALBENCH_WORKER_URL=http://<gpu-machine>:8800` (its name or IP), `EVALBENCH_WORKER_TOKEN`, and optionally `EVALBENCH_WORKER_NAME` in `.env.local`, then restart Evalbench. The Compute page shows the GPU when it connects. Allow port 8800 through that machine's firewall for your home network only. Away from home, use Tailscale rather than opening the port to the internet.

To test fine-tuned models in Evalbench, also run Ollama on the GPU machine, add `-e OLLAMA_EXPORT=1` (and give the container access to the `ollama` command), and point Evalbench's `OLLAMA_BASE_URL` at that machine. Finished models then appear as Ollama models with their lineage.

## Cloud GPU (24 GB or more)

**Modal**, billed by the second, idle costs nothing:

```bash
pip install modal && modal setup
modal secret create evalbench-worker WORKER_TOKEN=pick-a-long-secret
modal deploy modal_app.py
```

Then in `.env.local`:

```bash
EVALBENCH_CLOUD_WORKER_URL=https://<your-workspace>--evalbench-worker-web.modal.run
EVALBENCH_CLOUD_WORKER_TOKEN=pick-a-long-secret
EVALBENCH_CLOUD_GPU_HOURLY=1.10   # what your GPU costs per hour
```

The GPU defaults to an A10G (24 GB); set `EVALBENCH_MODAL_GPU` before deploying for a bigger one. The container stays up while Evalbench polls a running job and shuts down about five minutes after the last request.

**RunPod or any GPU machine**: run the Docker image as for a home machine and use its address as `EVALBENCH_CLOUD_WORKER_URL`. Remember to stop the pod when you're done: unlike Modal, it bills while idle.

### Spending safety

- Evalbench estimates cost before a job starts and won't start one above your cap or your daily and monthly limits.
- For hourly targets it records spend as the job runs and cancels the job at the cap or the time limit.
- The worker also kills a job that passes its time limit, in case Evalbench is closed.

## API

All endpoints take `Authorization: Bearer <WORKER_TOKEN>` when a token is set.

| Endpoint | |
|---|---|
| `GET /health` | GPU name and memory, trainer, busy, queue length, free disk |
| `POST /jobs` | `{job_id, base_model, method, config, train_jsonl, holdout_jsonl, time_limit_min}` |
| `GET /jobs/{id}` | `{status, progress, detail, log, error, result: {adapter_path, ollama_model?}}` |
| `POST /jobs/{id}/cancel` | Stops the job |

Training data arrives as JSONL in OpenAI's chat format (`{"messages": [...]}`) or, for DPO, `{"input": {"messages": [...]}, "preferred_output": [...], "non_preferred_output": [...]}`.

Job settings (`config`): `epochs`, `lr`, `lora_r`, `lora_alpha`, `max_seq_len`, `batch`, `grad_accum`, `beta` (DPO), and for logit distillation `teacher` (required), `top_k`, `temperature`, `alpha`.

The trainers are written against Unsloth and TRL's current APIs. If a library update renames an argument, the job fails with the library's message in its log; pin versions in `requirements-train.txt` once you have a working set.
