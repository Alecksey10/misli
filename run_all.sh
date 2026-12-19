#!/usr/bin/env bash
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "=== Starting Cognitive Platform ==="

# Start FastAPI backend in background
cd "$PROJECT_ROOT/backend"
source .venv/bin/activate
echo "Starting FastAPI backend on port 8000..."
uvicorn main:app --host 127.0.0.1 --port 8000 &
BACKEND_PID=$!

# Start Node.js frontend server
cd "$PROJECT_ROOT/frontend-server"
echo "Starting Node.js frontend server on port 3000..."
node server.js &
FRONTEND_PID=$!

echo "=================================================="
echo "Platform is running!"
echo "Frontend & App Hub: http://localhost:3000"
echo "FastAPI Backend:    http://localhost:8000/docs"
echo "=================================================="
echo "Press Ctrl+C to stop both servers."

trap "kill $BACKEND_PID $FRONTEND_PID; exit" INT TERM
wait
