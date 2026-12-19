#!/usr/bin/env bash
set -e

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "=== Setting up Cognitive Platform at $PROJECT_ROOT ==="

# 1. Backend Python Virtual Environment & Dependencies
echo "--- Setting up Backend (Python FastAPI) ---"
cd "$PROJECT_ROOT/backend"
if [ ! -d ".venv" ]; then
    python3 -m venv .venv
    echo "Created virtual environment .venv"
fi
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
echo "Backend dependencies installed successfully."

# 2. Frontend Dependencies
echo "--- Setting up Frontend (React + Vite) ---"
cd "$PROJECT_ROOT/frontend"
npm install
echo "Frontend dependencies installed successfully."

# 3. Frontend Server Dependencies (Node.js delivery proxy)
echo "--- Setting up Frontend Server (Node.js) ---"
cd "$PROJECT_ROOT/frontend-server"
npm install
echo "Frontend server dependencies installed successfully."

# 4. Build Frontend
echo "--- Building Frontend SPA ---"
cd "$PROJECT_ROOT/frontend"
npm run build
echo "Frontend built successfully into dist/."

echo "=== Setup complete! Run ./run_all.sh to start the platform. ==="
