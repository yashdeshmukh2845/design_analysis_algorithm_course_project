# QuickRoute: IEEE Conference Paper Package
## Overleaf & LaTeX Submission Guide

This directory contains the complete, publication-ready **IEEE Conference Paper** package for the **QuickRoute** course project. It is strictly isolated in this `ieee_paper/` folder and does not touch any application codebase.

---

### 📂 Folder Structure

```
ieee_paper/
├── main.tex                    # Full IEEE conference paper (LaTeX source)
├── references.bib              # IEEE format bibliography citations
├── generate_figures.py         # Python script used to render all 5 figures (300 DPI)
├── figures/                    # Publication-ready figures (both .pdf and .png)
│   ├── fig1_system_architecture.pdf / .png   # 4-Stage Decomposition Pipeline
│   ├── fig2_convergence_analysis.pdf / .png # 2-Opt Cost Trajectory vs Greedy
│   ├── fig3_runtime_complexity.pdf / .png    # Empirical vs Theoretical Scalability
│   ├── fig4_sla_compliance.pdf / .png       # SLA Success Under Rain & Rush Surges
│   └── fig5_multiobjective_radar.pdf / .png  # Radar Comparison across 5 Dimensions
└── README.md                   # This instruction guide
```

---

### 🚀 How to Open & Compile in Overleaf (Recommended)

1. **ZIP the `ieee_paper` folder**:
   - In Windows File Explorer, select the files inside `ieee_paper/` (`main.tex`, `references.bib`, and the `figures/` folder).
   - Right-click $\to$ **Compress to ZIP file** (name it `quickroute_ieee_paper.zip`).
2. **Upload to Overleaf**:
   - Go to [Overleaf](https://www.overleaf.com/).
   - Click **New Project** $\to$ **Upload Project**.
   - Select your `quickroute_ieee_paper.zip`.
3. **Compile**:
   - Overleaf will automatically detect `main.tex` and use the built-in `IEEEtran` compiler (`pdfLaTeX`).
   - Click **Recompile** to see the 2-column IEEE formatted PDF paper with all figures and tables embedded!

---

### 💻 How to Compile Locally (Offline with pdflatex / MiKTeX / TeX Live)

If you have a local LaTeX distribution installed:

```bash
cd d:\Yash\DAA_CP\ieee_paper
pdflatex main.tex
bibtex main
pdflatex main.tex
pdflatex main.tex
```

---

### 📊 Figures Included in Paper

| Figure | Filename | Description | Key Insight |
| :--- | :--- | :--- | :--- |
| **Fig. 1** | `fig1_system_architecture` | 4-Stage Algorithmic Dispatch Pipeline | Decouples NP-Hard routing into Partitioning $\to$ Knapsack $\to$ C++ 2-Opt $\to$ OSRM. |
| **Fig. 2** | `fig2_convergence_analysis` | Convergence & Edge-Untangling Dynamics | Shows $30.4\%$ cost drop over Greedy NN, converging within $1.8\%$ of Held-Karp exact optimum. |
| **Fig. 3** | `fig3_runtime_complexity` | Runtime Scalability vs Number of Nodes $N$ | Compares $\mathcal{O}(N!)$ Brute Force, $\mathcal{O}(N^2 2^N)$ DP, $\mathcal{O}(N^2)$ Greedy, and $\mathcal{O}(K N^2)$ 2-Opt. |
| **Fig. 4** | `fig4_sla_compliance` | On-Time SLA Compliance Under Surges | Proves SmartRoute preserves $87.5\%$ SLA under rain surges, while Greedy collapses to $62.5\%$. |
| **Fig. 5** | `fig5_multiobjective_radar`| Multi-Objective Radar Analysis | Balanced benchmark across distance, time, payload, scalability, and cost. |

---

### 📝 Paper Details
- **Paper Title**: QuickRoute: A Multi-Objective 2-Opt Local Search Framework for 10-Minute Quick-Commerce Fleet Dispatch and Route Optimization
- **Format**: IEEE 2-Column Conference Format (`IEEEtran.cls`)
- **Keywords**: TSP, VRP, 2-Opt Local Search, Held-Karp Dynamic Programming, OSRM, Quick-Commerce.
