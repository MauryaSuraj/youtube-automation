FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir piper-tts==1.3.0
WORKDIR /app
COPY server.py .
USER 65534:65534
EXPOSE 5000
CMD ["python", "server.py"]
