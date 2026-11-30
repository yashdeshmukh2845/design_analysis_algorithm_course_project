# QuickRoute: 10-Minute Quick-Commerce Fleet Dispatch Simulator
### Academic Course Project — CS3101: Design & Analysis of Algorithms (DAA)

[![C++11](https://img.shields.io/badge/Language-C%2B%2B11-00599C?logo=c%2B%2B)](https://isocpp.org/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?logo=fastapi)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/Frontend-React%2018%20%2B%20Vite-61DAFB?logo=react)](https://vitejs.dev/)
[![Leaflet](https://img.shields.io/badge/Maps-OpenStreetMap%20%2B%20Leaflet-199900?logo=leaflet)](https://leafletjs.com/)
[![OSRM](https://img.shields.io/badge/Routing-OSRM%20Road%20Engine-4285F4)](https://project-osrm.org/)

**QuickRoute** is an algorithmic platform modeling a real-world **10-minute quick-commerce delivery system** (inspired by Blinkit/Zepto). It solves the NP-Hard **Multi-Depot Capacitated Vehicle Routing Problem with Time Windows (MD-CVRPTW)** across real Pune dark stores, delivery partners, and customer orders.

The algorithmic core is implemented in **pure, native C++11 (`solver.cpp`)** compiled via `g++ -O3`, integrated seamlessly into a high-performance **FastAPI** backend and an interactive **React + Vite + Leaflet** visualization layer.

---

## 📑 Syllabus Mapping (Course: CS3101 — DAA)

This project directly implements and satisfies **Course Project Topic #5**:
> *"Different exact and approximation algorithms for Travelling-Sales-Person Problem"*

| Syllabus Unit | Concept Implemented | Exact Project Mapping & Code File |
| :--- | :--- | :--- |
| **Unit I: Asymptotic Analysis** | Big-$\mathcal{O}$ Time & Space Complexity | Runtime measurement, node exploration counts, empirical benchmark curves. |
| **Unit III: Dynamic Programming** | Exact TSP Solution via Bitmasks | **Held-Karp Bitmask DP** ($\mathcal{O}(N^2 \cdot 2^N)$) implemented in `solver.cpp` (`solveHeldKarp`). |
| **Unit IV: Greedy Strategy** | Greedy Heuristic & Knapsack | **Greedy Nearest Neighbor** ($\mathcal{O}(N^2)$) + **Greedy Bin-Packing** for rider bag weight/order limits. |
| **Unit VI: NP-Hardness & Heuristics** | Polynomial-Time Local Search | **Multi-Objective 2-Opt Local Search** ($\mathcal{O}(K \cdot N^2)$) untangling overlapping road paths in `solver.cpp`. |

---

## ⚡ 3-Stage Algorithmic Dispatch Pipeline

In quick-commerce logistics, solving the multi-depot fleet dispatch in real time is computationally intractable ($\mathcal{NP}$-Hard). QuickRoute decomposes this into a 3-stage pipeline:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   STAGE 1: Spatial Graph Partitioning                  │
│       Partitions each customer order to the nearest Dark Store hub     │
│             using minimum Haversine geodesic distance.                │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────────┐
│              STAGE 2: Greedy Knapsack / Bin-Packing Allocation         │
│  • Orders sorted by urgency: VIP 10-Min SLA first, then arrival deadline│
│  • Enforces rider capacity limits: Total weight <= 15-20 kg             │
│  • Enforces bag volume limits: Total orders <= 4-6 orders per rider     │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────────┐
│         STAGE 3: Native C++ Multi-Objective 2-Opt Route Optimization   │
│  • Computes Multi-Objective Cost Tensor: Distance + Traffic + Weather  │
│  • Phase A: Builds initial route via Greedy Nearest Neighbor O(N²)     │
│  • Phase B: Iterative 2-Opt edge swaps O(K · N²) in native C++        │
│  • Output: Sub-millisecond optimal delivery drop sequence              │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────────┐
│              STAGE 4: Physical Road Network Snapping (OSRM)            │
│  • Snaps optimal sequence to actual Pune streets via OpenStreetMap     │
│  • Over 2,700 real GPS road coordinates (FC Rd, Senapati Bapat, Baner) │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 🎯 Key Presentation Modules

The UI is streamlined into two dedicated presentation tabs:

### 1. ⚔️ Model Comparison (`/compare`)
Side-by-side animated race comparing **SmartRoute (NN + 2-Opt)** against **Blinkit Baseline (Greedy NN)** under real-world delivery constraints:
- **🚦 Traffic Congestion**: `Low (1.0x)`, `Moderate (1.3x)`, `Rush Hour (1.6x)`, `Gridlock (2.0x)`.
- **🌧️ Weather Delay**: `Clear (1.0x)`, `Rain (+35% delay)`, `Storm (+70% delay)`.
- **🎒 Grocery Payload Resistance**: Heavier orders ($5\text{kg+}$) penalize long detours.
- **⚡ 10-Min VIP Customer SLAs**: Applies a $28\%$ priority discount ($0.72\times$), attracting earlier visits.
- **Visuals**: Dual HTML5 canvases showing real-time edge untangling, step-by-step 2-opt swaps, and trade-off comparison metrics.

### 2. 🛵 Blinkit Fleet Dispatch (`/`)
Live geographic dispatch simulator across Pune Dark Stores (**Shivajinagar**, **Baner**, **Kothrud**):
- **Real Pune Street Geometry**: Riders navigate actual Pune road curves (via OSRM) instead of straight lines through buildings.
- **Minimalist & Elegant Map Markers**:
  - **🏬 Dark Store Hub**: Compact 28px dark slate badge with amber warehouse icon and store code.
  - **📍 Delivery Stations**: 22px circular pins (`10m VIP`, `20m Standard`, `✓ Delivered`, `⚡ En Route`).
  - **🛵 Real-Time Riders**: 32px precision GPS navigation cursors that smoothly rotate with road bearings.
- **Interactive Scrubber & HUD**: Drag the timeline slider ($0\%$ to $100\%$), toggle speed ($0.5\times, 1\times, 2\times, 4\times$), and monitor the 10-minute countdown clock and fleet distance.

---

## 🛠️ Technology Stack & Architecture

- **Algorithmic Core**: C++11 (`g++ -O3`), STL `std::vector`, bitmasks, fast I/O.
- **Backend API**: Python 3.10+, FastAPI, Uvicorn, Pydantic v2.
- **Frontend App**: React 18, TypeScript, Vite, Tailwind CSS.
- **Geographic Mapping**: Leaflet, React-Leaflet, OpenStreetMap, OSRM.

---

## 🚀 How to Run the Project

### Prerequisites
- Python 3.9+ installed
- Node.js 18+ and npm installed
- MinGW GCC (`g++`) installed (optional, precompiled binary included)

---

### Step 1: Start the Backend (Terminal 1)

```powershell
cd backend

# If using a virtual environment:
# .\venv\Scripts\Activate.ps1

pip install -r requirements.txt
python run_backend.py
```
*Backend runs on: **`http://localhost:8000`** (Swagger API Docs: `http://localhost:8000/docs`)*

---

### Step 2: Start the Frontend (Terminal 2)

```powershell
cd frontend
npm install
npm run dev
```
*Frontend runs on: **`http://localhost:5173`** (or `http://localhost:5174`)*

---

### Step 3: Standalone C++ Engine Viva Verification (Terminal 3)

To demonstrate the compiled C++ solver running independently in front of your examiner:

```powershell
cd backend/app/algorithms/cpp

# Compile (takes ~1 second):
g++ -O3 -std=c++11 solver.cpp -o solver.exe

# Execute with demo multi-objective cost matrix:
'{"algorithm": "Multi-Objective NN + 2-Opt", "cost_matrix": [[0, 2.5, 3.1], [2.5, 0, 1.8], [3.1, 1.8, 0]], "return_to_depot": true}' | .\solver.exe
```

**Output:**
```json
{
  "algorithm": "Multi-Objective NN + 2-Opt",
  "complexity": "O(N^2 + K*N^2) Multi-Objective Local Search",
  "cost": 7.400,
  "distance_km": 7.400,
  "travel_time_min": 7.400,
  "nodes_explored": 4,
  "nodes_pruned": 0,
  "execution_time_ms": 0.000,
  "is_optimal": false,
  "route": [0, 1, 2, 0]
}
```

---

## 📂 Repository File Structure

```
d:/Yash/DAA_CP/
├── backend/
│   ├── app/
│   │   ├── algorithms/
│   │   │   ├── cpp/
│   │   │   │   ├── solver.cpp        # Pure C++ DAA Core (NN, 2-Opt, Held-Karp DP)
│   │   │   │   └── solver.exe        # Precompiled native Windows binary
│   │   │   ├── cpp_bridge.py         # Subprocess standard I/O communication bridge
│   │   │   ├── two_opt.py            # Python 2-Opt wrapper calling C++
│   │   │   └── base.py               # RouteResult schemas
│   │   ├── api/
│   │   │   └── quick_commerce.py     # 3-Stage Quick Commerce dispatch engine
│   │   ├── services/
│   │   │   ├── road_router.py        # OSRM turn-by-turn road geometry service
│   │   │   └── road_cache.json       # Pre-cached Pune road network coordinates
│   │   └── main.py                   # FastAPI server entry point
│   ├── requirements.txt
│   └── run_backend.py                # Server launcher script
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── Navbar.tsx            # Streamlined 2-tab navigation bar
│   │   │   └── QuickCommerceMap.tsx  # Leaflet simulator with real-road animation
│   │   ├── pages/
│   │   │   ├── ModelComparisonPage.tsx # SmartRoute vs. Blinkit algorithm battle
│   │   │   └── QuickCommerceDispatchPage.tsx # Fleet dispatch simulator page
│   │   ├── types/
│   │   │   └── index.ts              # TypeScript definitions
│   │   ├── App.tsx                   # Routing configuration
│   │   └── index.css                 # Custom animation keyframes & Leaflet CSS
│   ├── package.json
│   └── vite.config.ts
│
└── README.md
```

---

## 👥 Contributors & Academic Viva Credits
- **Course**: CS3101 — Design and Analysis of Algorithms
- **Project Topic**: Different Exact and Approximation Algorithms for TSP
- **Platform**: QuickRoute (Blinkit Fleet Dispatch & Multi-Objective Route Optimization)
