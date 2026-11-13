"""
The worker on a Modal cloud GPU, billed by the second while it runs.

  pip install modal && modal setup
  modal secret create evalbench-worker WORKER_TOKEN=<a long random string>
  modal deploy modal_app.py

Modal prints a URL. Put it in EvalBench's .env.local as
EVALBENCH_CLOUD_WORKER_URL, with EVALBENCH_CLOUD_WORKER_TOKEN set to the same
token, and EVALBENCH_CLOUD_GPU_HOURLY to the GPU's hourly price.

The container stays up while EvalBench polls a running job and shuts down
about five minutes after the last request, so an idle worker costs nothing.
Change GPU below for bigger models ("A100-40GB", "H100").
"""

import os

import modal

GPU = os.environ.get("EVALBENCH_MODAL_GPU", "A10G")  # 24 GB

image = (
    modal.Image.from_registry("pytorch/pytorch:2.5.1-cuda12.4-cudnn9-devel", add_python="3.11")
    .pip_install_from_requirements("requirements-train.txt")
    .add_local_dir(".", "/worker", ignore=["runs", "__pycache__"])
)
runs = modal.Volume.from_name("evalbench-runs", create_if_missing=True)
app = modal.App("evalbench-worker")


@app.function(image=image, gpu=GPU, timeout=8 * 3600, scaledown_window=300, max_containers=1, volumes={"/runs": runs}, secrets=[modal.Secret.from_name("evalbench-worker")])
@modal.asgi_app()
def web():
    import sys

    os.environ["WORK_DIR"] = "/runs"
    os.environ["HF_HOME"] = "/runs/.hf"
    sys.path.insert(0, "/worker")
    from server import app as fastapi_app

    return fastapi_app
