FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 CUTOUT_MODEL_DIR=/models
RUN pip install --no-cache-dir numpy==1.26.4 Pillow==12.1.1 onnxruntime==1.22.1
WORKDIR /app
COPY server.py .
EXPOSE 5003
CMD ["python","server.py"]
