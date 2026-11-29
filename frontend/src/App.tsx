import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { QuickCommerceDispatchPage } from './pages/QuickCommerceDispatchPage';
import { ModelComparisonPage } from './pages/ModelComparisonPage';

export function App() {
  return (
    <Router>
      <div className="min-h-screen bg-[#080C14] text-slate-100 flex flex-col font-sans selection:bg-amber-500 selection:text-slate-950">
        <Navbar />

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <Routes>
            {/* Primary Tab 1: Model Comparison — SmartRoute vs. Blinkit Animated Battle */}
            <Route path="/compare" element={<ModelComparisonPage />} />

            {/* Primary Tab 2: 10-Minute Blinkit Quick Commerce Fleet Dispatch */}
            <Route path="/" element={<QuickCommerceDispatchPage />} />
            <Route path="/dispatch" element={<Navigate to="/" replace />} />

            {/* Redirect any legacy/unneeded URLs back to Primary Tabs */}
            <Route path="/lab" element={<Navigate to="/compare" replace />} />
            <Route path="/benchmark" element={<Navigate to="/compare" replace />} />
            <Route path="/viva" element={<Navigate to="/compare" replace />} />
            <Route path="/docs" element={<Navigate to="/compare" replace />} />
            <Route path="/dashboard" element={<Navigate to="/" replace />} />
            <Route path="/optimizer" element={<Navigate to="/" replace />} />
            <Route path="/visualizer" element={<Navigate to="/compare" replace />} />
            <Route path="/builder" element={<Navigate to="/" replace />} />
            <Route path="/comparison" element={<Navigate to="/compare" replace />} />
            <Route path="/reports" element={<Navigate to="/compare" replace />} />
            <Route path="/datasets" element={<Navigate to="/" replace />} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>

        <footer className="bg-slate-900/60 border-t border-slate-800/80 py-4 mt-8">
          <div className="max-w-7xl mx-auto px-4 text-center text-xs font-mono text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span>QuickRoute — Blinkit Quick-Commerce 10-Min Dispatch Simulator</span>
            <span>Sem 5 Design & Analysis of Algorithms (DAA) Course Project</span>
          </div>
        </footer>
      </div>
    </Router>
  );
}

export default App;
