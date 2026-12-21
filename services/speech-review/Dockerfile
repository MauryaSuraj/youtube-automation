FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 HF_HOME=/models
RUN pip install --no-cache-dir faster-whisper==1.1.1
WORKDIR /app
COPY server.py .
EXPOSE 5001
CMD ["python","server.py"]
