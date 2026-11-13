# EvalBench training worker with Unsloth. Needs an NVIDIA GPU and the
# NVIDIA container toolkit (Docker Desktop on Windows with WSL 2 has it).
FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-devel

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 WORK_DIR=/runs HF_HOME=/runs/.hf
WORKDIR /worker
COPY requirements.txt requirements-train.txt ./
RUN pip install -r requirements-train.txt
COPY *.py ./
EXPOSE 8800
VOLUME ["/runs"]
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8800"]
