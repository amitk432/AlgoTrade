FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN mkdir -p /srv/backtest-exports /srv/tick-cache /srv/delta-settings /srv/gold-data && chown 65534:65534 /srv/backtest-exports /srv/tick-cache /srv/delta-settings /srv/gold-data
USER 65534
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000"]
