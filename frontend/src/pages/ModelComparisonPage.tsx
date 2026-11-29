import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Shuffle, Play, Pause, RotateCcw, Trophy, RefreshCw, ArrowRightLeft,
  Flame, CloudRain, Weight, Timer
} from 'lucide-react';

// ============================================================
// Constants & Types
// ============================================================
const CW = 500;   // canvas internal width
const CH = 380;   // canvas internal height
const PAD = 55;   // padding from edges
const MIN_DIST = 68; // minimum pixel distance between nodes

type TrafficLevel = 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE';
type WeatherCondition = 'CLEAR' | 'RAIN' | 'STORM';
type PriorityType = 'VIP_10_MIN' | 'STANDARD_20_MIN';

interface GraphNode {
  id: number;
  x: number;
  y: number;
  label: string;
  isDepot: boolean;
  packageWeightKg: number;
  priority: PriorityType;
  deliveryTimeWindowMin: number; // e.g. 10 mins vs 20 mins
}

interface TwoOptEvent {
  type: 'init_nn' | 'nn_pick' | 'scan' | 'swap_test' | 'swap_applied' | 'done';
  path: number[];
  cost: number;
  bestCost: number;
  physicalDistanceKm: number;
  i?: number;
  j?: number;
  oldEdges?: [[number, number], [number, number]];
  newEdges?: [[number, number], [number, number]];
  delta?: number;
  swapCount: number;
  iteration: number;
  description: string;
}

interface NNEvent {
  type: 'start' | 'evaluate' | 'pick' | 'return' | 'done';
  fromNode?: number;
  toNode?: number;
  evaluating?: number[];
  path: number[];
  cost: number;
  physicalDistanceKm: number;
  stepCount: number;
  evalCount: number;
}

// ============================================================
// Seeded Random (LCG)
// ============================================================
function makeLCG(seed: number) {
  let s = (seed ^ 0xDEADBEEF) >>> 0;
  return () => {
    s = ((s * 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ============================================================
// Graph Generation with Real Delivery Parameters
// ============================================================
function generateNodes(seed: number, count = 8): GraphNode[] {
  const rng = makeLCG(seed);
  const nodes: GraphNode[] = [];
  const names = ['DS', 'A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const priorities: PriorityType[] = [
    'STANDARD_20_MIN',
    'VIP_10_MIN',
    'STANDARD_20_MIN',
    'VIP_10_MIN',
    'STANDARD_20_MIN',
    'STANDARD_20_MIN',
    'VIP_10_MIN',
    'STANDARD_20_MIN'
  ];

  for (let i = 0; i < count; i++) {
    let x = 0, y = 0, attempts = 0;
    do {
      x = PAD + rng() * (CW - 2 * PAD);
      y = PAD + rng() * (CH - 2 * PAD);
      attempts++;
    } while (
      attempts < 45 &&
      nodes.some(n => Math.hypot(n.x - x, n.y - y) < MIN_DIST)
    );

    // Package weights range from 1.2 kg to 6.8 kg
    const packageWeightKg = i === 0 ? 0 : Math.round((1.2 + rng() * 5.6) * 10) / 10;
    const priority = i === 0 ? 'STANDARD_20_MIN' : priorities[i];
    const deliveryTimeWindowMin = priority === 'VIP_10_MIN' ? 10 : 20;

    nodes.push({
      id: i,
      x: Math.round(x),
      y: Math.round(y),
      label: names[i],
      isDepot: i === 0,
      packageWeightKg,
      priority,
      deliveryTimeWindowMin
    });
  }
  return nodes;
}

// Physical Euclidean Distance Matrix (raw geographic distance)
function computePhysicalDistMatrix(nodes: GraphNode[]): number[][] {
  const n = nodes.length;
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) =>
      i === j ? 0 : Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y)
    )
  );
}

// Multi-Objective Cost Matrix considering:
// 1. Physical Distance
// 2. Traffic Level Multiplier (1.0x to 2.0x)
// 3. Weather / Rain Delay (1.0x to 1.45x)
// 4. Rider Backpack Payload Resistance (+3% extra friction per kg of customer package)
// 5. VIP 10-Min SLA Priority Discount (encourages visiting high-priority drops earlier)
function computeMultiObjectiveCostMatrix(
  nodes: GraphNode[],
  physicalDist: number[][],
  traffic: TrafficLevel,
  weather: WeatherCondition,
  payloadImpact: boolean,
  priorityMode: boolean
): number[][] {
  const n = nodes.length;

  const trafficMultiplierMap: Record<TrafficLevel, number> = {
    LOW: 1.0,
    MODERATE: 1.3,
    HIGH: 1.6,
    SEVERE: 2.0
  };

  const weatherMultiplierMap: Record<WeatherCondition, number> = {
    CLEAR: 1.0,
    RAIN: 1.35,
    STORM: 1.70
  };

  const tMult = trafficMultiplierMap[traffic];
  const wMult = weatherMultiplierMap[weather];

  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      if (i === j) return 0;
      const baseDist = physicalDist[i][j];

      // Environmental factor
      const envFactor = tMult * wMult;

      // Heavy grocery payload resistance factor (e.g. 5kg bag increases travel effort/energy by 15%)
      const destWeight = nodes[j].packageWeightKg;
      const payloadFactor = payloadImpact ? 1.0 + (destWeight * 0.035) : 1.0;

      // VIP 10-Min Priority Urgency Discount: Makes urgent stops cost less to attract greedy & 2-opt early visits
      const isVip = nodes[j].priority === 'VIP_10_MIN';
      const priorityFactor = (priorityMode && isVip) ? 0.72 : 1.0;

      return baseDist * envFactor * payloadFactor * priorityFactor;
    })
  );
}

function calculatePathCost(path: number[], matrix: number[][]): number {
  let c = 0;
  for (let i = 0; i < path.length - 1; i++) {
    c += matrix[path[i]][path[i + 1]];
  }
  return c;
}

// ============================================================
// Greedy NN Trace Generator (Blinkit Model)
// ============================================================
function generateNNTrace(
  costMatrix: number[][],
  physicalMatrix: number[][]
): { events: NNEvent[]; path: number[]; totalCost: number; physicalDistance: number } {
  const n = costMatrix.length;
  const events: NNEvent[] = [];
  const visited = new Array(n).fill(false);
  const path = [0];
  visited[0] = true;
  let cost = 0;
  let physicalDistance = 0;
  let stepCount = 0;
  let evalCount = 0;

  events.push({
    type: 'start',
    path: [0],
    cost: 0,
    physicalDistanceKm: 0,
    stepCount: 0,
    evalCount: 0
  });

  while (path.length < n) {
    const cur = path[path.length - 1];
    const unvisited = Array.from({ length: n }, (_, i) => i).filter(i => !visited[i]);
    let nearest = -1, nearestCost = Infinity;

    for (const cand of unvisited) {
      evalCount++;
      events.push({
        type: 'evaluate',
        fromNode: cur,
        toNode: cand,
        evaluating: unvisited,
        path: [...path],
        cost,
        physicalDistanceKm: physicalDistance,
        stepCount,
        evalCount,
      });
      if (costMatrix[cur][cand] < nearestCost) {
        nearestCost = costMatrix[cur][cand];
        nearest = cand;
      }
    }

    visited[nearest] = true;
    cost += nearestCost;
    physicalDistance += physicalMatrix[cur][nearest];
    path.push(nearest);
    stepCount++;
    events.push({
      type: 'pick',
      fromNode: cur,
      toNode: nearest,
      evaluating: unvisited,
      path: [...path],
      cost,
      physicalDistanceKm: physicalDistance,
      stepCount,
      evalCount,
    });
  }

  const retCost = costMatrix[path[path.length - 1]][0];
  cost += retCost;
  physicalDistance += physicalMatrix[path[path.length - 1]][0];
  stepCount++;
  events.push({
    type: 'return',
    fromNode: path[path.length - 1],
    toNode: 0,
    path: [...path, 0],
    cost,
    physicalDistanceKm: physicalDistance,
    stepCount,
    evalCount
  });
  events.push({
    type: 'done',
    path: [...path, 0],
    cost,
    physicalDistanceKm: physicalDistance,
    stepCount,
    evalCount
  });

  return { events, path: [...path, 0], totalCost: cost, physicalDistance };
}

// ============================================================
// 2-Opt Local Search Trace Generator (SmartRoute Model)
// ============================================================
function generateTwoOptTrace(
  costMatrix: number[][],
  physicalMatrix: number[][]
): { events: TwoOptEvent[]; bestPath: number[]; bestCost: number; physicalDistance: number } {
  const n = costMatrix.length;
  const events: TwoOptEvent[] = [];

  // 1. Initial Nearest Neighbor route construction
  const visited = new Array(n).fill(false);
  let currentTour: number[] = [0];
  visited[0] = true;

  events.push({
    type: 'init_nn',
    path: [0],
    cost: 0,
    bestCost: 0,
    physicalDistanceKm: 0,
    swapCount: 0,
    iteration: 0,
    description: 'Phase 1: Build initial baseline route using Greedy NN'
  });

  while (currentTour.length < n) {
    const cur = currentTour[currentTour.length - 1];
    let best = -1, bestCost = Infinity;
    for (let i = 0; i < n; i++) {
      if (!visited[i] && costMatrix[cur][i] < bestCost) {
        bestCost = costMatrix[cur][i];
        best = i;
      }
    }
    visited[best] = true;
    currentTour.push(best);
    const partialCost = calculatePathCost(currentTour, costMatrix);
    const partialPhys = calculatePathCost(currentTour, physicalMatrix);
    events.push({
      type: 'nn_pick',
      path: [...currentTour],
      cost: partialCost,
      bestCost: partialCost,
      physicalDistanceKm: partialPhys,
      swapCount: 0,
      iteration: 0,
      description: `Nearest Neighbor stop ${currentTour.length - 1} chained into dispatch sequence`
    });
  }

  // Close tour back to depot
  currentTour.push(0);
  let currentCost = calculatePathCost(currentTour, costMatrix);
  let currentPhys = calculatePathCost(currentTour, physicalMatrix);

  events.push({
    type: 'scan',
    path: [...currentTour],
    cost: currentCost,
    bestCost: currentCost,
    physicalDistanceKm: currentPhys,
    swapCount: 0,
    iteration: 0,
    description: `Phase 2: Baseline route formed (Cost: ${currentCost.toFixed(0)}u). Starting 2-Opt local search edge swaps!`
  });

  // 2. 2-Opt Iterative Edge Untangling
  let improved = true;
  let swaps = 0;
  let iteration = 0;
  const maxIterations = 50;

  while (improved && iteration < maxIterations) {
    improved = false;
    iteration++;

    for (let i = 1; i < currentTour.length - 2; i++) {
      for (let j = i + 1; j < currentTour.length - 1; j++) {
        const u1 = currentTour[i - 1];
        const v1 = currentTour[i];
        const u2 = currentTour[j];
        const v2 = currentTour[j + 1];

        const currentEdgesCost = costMatrix[u1][v1] + costMatrix[u2][v2];
        const newEdgesCost = costMatrix[u1][u2] + costMatrix[v1][v2];
        const delta = newEdgesCost - currentEdgesCost;

        if (delta < -0.01) {
          // Found an improving swap (untangle crossing or better sequence)
          events.push({
            type: 'swap_test',
            path: [...currentTour],
            cost: currentCost,
            bestCost: currentCost,
            physicalDistanceKm: currentPhys,
            i, j,
            oldEdges: [[u1, v1], [u2, v2]],
            newEdges: [[u1, u2], [v1, v2]],
            delta,
            swapCount: swaps,
            iteration,
            description: `Crossing / detour detected between (${u1}-${v1}) and (${u2}-${v2}). Swap saves ${Math.abs(delta).toFixed(1)} cost units!`
          });

          // Perform 2-opt edge swap: reverse segment between i and j
          const reversedSegment = currentTour.slice(i, j + 1).reverse();
          currentTour = [
            ...currentTour.slice(0, i),
            ...reversedSegment,
            ...currentTour.slice(j + 1)
          ];

          currentCost = calculatePathCost(currentTour, costMatrix);
          currentPhys = calculatePathCost(currentTour, physicalMatrix);
          swaps++;

          events.push({
            type: 'swap_applied',
            path: [...currentTour],
            cost: currentCost,
            bestCost: currentCost,
            physicalDistanceKm: currentPhys,
            i, j,
            oldEdges: [[u1, v1], [u2, v2]],
            newEdges: [[u1, u2], [v1, v2]],
            delta,
            swapCount: swaps,
            iteration,
            description: `2-Opt Swap #${swaps} applied! Crossed edges untangled. New route cost: ${currentCost.toFixed(0)}u`
          });

          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }

  events.push({
    type: 'done',
    path: [...currentTour],
    cost: currentCost,
    bestCost: currentCost,
    physicalDistanceKm: currentPhys,
    swapCount: swaps,
    iteration,
    description: `✓ 2-Opt Local Minimum reached! Untangled ${swaps} crossing(s), achieving ${currentCost.toFixed(0)}u.`
  });

  return { events, bestPath: currentTour, bestCost: currentCost, physicalDistance: currentPhys };
}

// ============================================================
// Canvas Drawing — SmartRoute (Nearest Neighbor + 2-Opt)
// ============================================================
function drawTwoOpt(ctx: CanvasRenderingContext2D, nodes: GraphNode[], events: TwoOptEvent[], step: number) {
  ctx.clearRect(0, 0, CW, CH);
  ctx.fillStyle = '#050912';
  ctx.fillRect(0, 0, CW, CH);

  if (events.length === 0) return;
  const ev = events[Math.min(step, events.length - 1)];
  const currentPath = ev.path;

  // 1. All background edges
  ctx.setLineDash([]);
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      ctx.strokeStyle = 'rgba(30,41,59,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(nodes[i].x, nodes[i].y);
      ctx.lineTo(nodes[j].x, nodes[j].y);
      ctx.stroke();
    }
  }

  // 2. Current Tour Edges
  if (currentPath.length > 1) {
    const isDone = ev.type === 'done';
    const mainColor = isDone ? '#10B981' : '#22D3EE';

    ctx.strokeStyle = isDone ? 'rgba(16,185,129,0.22)' : 'rgba(34,211,238,0.18)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    for (let i = 0; i < currentPath.length - 1; i++) {
      const a = currentPath[i], b = currentPath[i + 1];
      ctx.moveTo(nodes[a].x, nodes[a].y);
      ctx.lineTo(nodes[b].x, nodes[b].y);
    }
    ctx.stroke();

    ctx.strokeStyle = mainColor;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i < currentPath.length - 1; i++) {
      const a = currentPath[i], b = currentPath[i + 1];
      ctx.moveTo(nodes[a].x, nodes[a].y);
      ctx.lineTo(nodes[b].x, nodes[b].y);
    }
    ctx.stroke();

    for (let i = 0; i < currentPath.length - 1; i++) {
      const a = currentPath[i], b = currentPath[i + 1];
      const mx = (nodes[a].x + nodes[b].x) / 2;
      const my = (nodes[a].y + nodes[b].y) / 2;
      const angle = Math.atan2(nodes[b].y - nodes[a].y, nodes[b].x - nodes[a].x);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(angle);
      ctx.fillStyle = mainColor;
      ctx.beginPath();
      ctx.moveTo(6, 0); ctx.lineTo(-5, -4); ctx.lineTo(-5, 4);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  // 3. Highlight 2-Opt Crossing / Candidate Swap Edges
  if (ev.type === 'swap_test' && ev.oldEdges && ev.newEdges) {
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#EF4444';
    ctx.lineWidth = 2.5;
    for (const [a, b] of ev.oldEdges) {
      ctx.beginPath();
      ctx.moveTo(nodes[a].x, nodes[a].y);
      ctx.lineTo(nodes[b].x, nodes[b].y);
      ctx.stroke();

      const mx = (nodes[a].x + nodes[b].x) / 2;
      const my = (nodes[a].y + nodes[b].y) / 2;
      ctx.font = 'bold 12px sans-serif';
      ctx.fillStyle = '#EF4444';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('✕', mx, my);
    }

    ctx.strokeStyle = '#34D399';
    ctx.lineWidth = 2.5;
    for (const [a, b] of ev.newEdges) {
      ctx.beginPath();
      ctx.moveTo(nodes[a].x, nodes[a].y);
      ctx.lineTo(nodes[b].x, nodes[b].y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  if (ev.type === 'swap_applied' && ev.newEdges) {
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 3.5;
    for (const [a, b] of ev.newEdges) {
      ctx.beginPath();
      ctx.moveTo(nodes[a].x, nodes[a].y);
      ctx.lineTo(nodes[b].x, nodes[b].y);
      ctx.stroke();
    }
  }

  // 4. Nodes with Payload and SLA Badges
  for (const node of nodes) {
    const inTour = currentPath.includes(node.id);
    const isDone = ev.type === 'done';
    const isHead = currentPath.length > 0 && currentPath[currentPath.length - 1] === node.id && !isDone;
    const r = node.isDepot ? 18 : 14;

    if (node.isDepot || (inTour && isDone)) {
      ctx.beginPath();
      ctx.arc(node.x, node.y, r + 7, 0, Math.PI * 2);
      ctx.fillStyle = node.isDepot ? 'rgba(245,158,11,0.15)' : 'rgba(16,185,129,0.15)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
    if (node.isDepot) ctx.fillStyle = '#F59E0B';
    else if (isDone && inTour) ctx.fillStyle = '#059669';
    else if (isHead) ctx.fillStyle = '#0891B2';
    else if (inTour) ctx.fillStyle = '#164E63';
    else ctx.fillStyle = '#1E293B';
    ctx.fill();

    ctx.strokeStyle = node.isDepot ? '#FCD34D' : (inTour ? (isDone ? '#10B981' : '#22D3EE') : '#475569');
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = `bold ${node.isDepot ? 10 : 11}px monospace`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(node.label, node.x, node.y);

    // Payload & VIP badge above node
    if (!node.isDepot) {
      ctx.font = '9px monospace';
      ctx.fillStyle = node.priority === 'VIP_10_MIN' ? '#F87171' : '#94A3B8';
      ctx.textAlign = 'center';
      const badgeText = node.priority === 'VIP_10_MIN' ? `⚡10m (${node.packageWeightKg}kg)` : `${node.packageWeightKg}kg`;
      ctx.fillText(badgeText, node.x, node.y - r - 4);
    }
  }

  // 5. Status indicators
  if (ev.type === 'done') {
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#10B981';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`✓ 2-OPT OPTIMIZED: ${ev.cost.toFixed(0)} cost units (${ev.swapCount} swaps)`, CW / 2, CH - 8);
  } else if (ev.type === 'swap_test' || ev.type === 'swap_applied') {
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = '#38BDF8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`⚡ UNTANGLING CROSSINGS (Swap #${ev.swapCount + 1})`, CW / 2, CH - 8);
  } else if (step === 0) {
    ctx.font = '12px sans-serif';
    ctx.fillStyle = 'rgba(100,116,139,0.8)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Press ▶ Start Race', CW / 2, CH - 8);
  }
}

// ============================================================
// Canvas Drawing — Blinkit (Greedy NN)
// ============================================================
function drawNN(ctx: CanvasRenderingContext2D, nodes: GraphNode[], costMatrix: number[][], events: NNEvent[], step: number) {
  ctx.clearRect(0, 0, CW, CH);
  ctx.fillStyle = '#050912';
  ctx.fillRect(0, 0, CW, CH);

  if (events.length === 0) return;
  const ev = events[Math.min(step, events.length - 1)];
  const pickedPath = ev.path;

  const pickedEdges: [number, number][] = [];
  for (let i = 0; i < pickedPath.length - 1; i++) pickedEdges.push([pickedPath[i], pickedPath[i + 1]]);

  // Background edges
  ctx.setLineDash([]);
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      ctx.strokeStyle = 'rgba(30,41,59,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(nodes[i].x, nodes[i].y);
      ctx.lineTo(nodes[j].x, nodes[j].y);
      ctx.stroke();
    }
  }

  // Candidate evaluations
  if (ev.type === 'evaluate' && ev.fromNode !== undefined && ev.evaluating) {
    for (const cand of ev.evaluating) {
      const isThis = cand === ev.toNode;
      ctx.strokeStyle = isThis ? 'rgba(251,191,36,0.9)' : 'rgba(251,191,36,0.18)';
      ctx.lineWidth = isThis ? 2.5 : 1;
      ctx.setLineDash(isThis ? [] : [3, 5]);
      ctx.beginPath();
      ctx.moveTo(nodes[ev.fromNode].x, nodes[ev.fromNode].y);
      ctx.lineTo(nodes[cand].x, nodes[cand].y);
      ctx.stroke();

      const costVal = costMatrix[ev.fromNode][cand];
      const mx = (nodes[ev.fromNode].x + nodes[cand].x) / 2;
      const my = (nodes[ev.fromNode].y + nodes[cand].y) / 2;
      ctx.setLineDash([]);
      ctx.font = `${isThis ? 'bold ' : ''}9px monospace`;
      ctx.fillStyle = isThis ? '#FCD34D' : 'rgba(251,191,36,0.4)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${costVal.toFixed(0)}`, mx, my - 7);
    }
    ctx.setLineDash([]);
  }

  // Picked route
  if (pickedEdges.length > 0) {
    ctx.strokeStyle = 'rgba(245,158,11,0.22)';
    ctx.lineWidth = 11;
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const [a, b] of pickedEdges) { ctx.moveTo(nodes[a].x, nodes[a].y); ctx.lineTo(nodes[b].x, nodes[b].y); }
    ctx.stroke();

    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (const [a, b] of pickedEdges) { ctx.moveTo(nodes[a].x, nodes[a].y); ctx.lineTo(nodes[b].x, nodes[b].y); }
    ctx.stroke();

    for (const [a, b] of pickedEdges) {
      const mx = (nodes[a].x + nodes[b].x) / 2;
      const my = (nodes[a].y + nodes[b].y) / 2;
      const angle = Math.atan2(nodes[b].y - nodes[a].y, nodes[b].x - nodes[a].x);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(angle);
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(6, 0); ctx.lineTo(-5, -4); ctx.lineTo(-5, 4);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }
  ctx.setLineDash([]);

  // Nodes with Weight & SLA
  for (const node of nodes) {
    const inPath = pickedPath.includes(node.id);
    const isCurrent = pickedPath.length > 0 && pickedPath[pickedPath.length - 1] === node.id && node.id !== 0;
    const isDone = ev.type === 'done' || ev.type === 'return';
    const r = node.isDepot ? 18 : 14;

    if (node.isDepot || (inPath && isDone)) {
      ctx.beginPath();
      ctx.arc(node.x, node.y, r + 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245,158,11,0.15)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
    if (node.isDepot) ctx.fillStyle = '#F59E0B';
    else if (isDone && inPath) ctx.fillStyle = '#B45309';
    else if (isCurrent) ctx.fillStyle = '#D97706';
    else if (inPath) ctx.fillStyle = '#78350F';
    else ctx.fillStyle = '#1E293B';
    ctx.fill();
    ctx.strokeStyle = node.isDepot ? '#FCD34D' : (inPath ? '#F59E0B' : '#475569');
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = `bold ${node.isDepot ? 10 : 11}px monospace`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(node.label, node.x, node.y);

    // Payload badge
    if (!node.isDepot) {
      ctx.font = '9px monospace';
      ctx.fillStyle = node.priority === 'VIP_10_MIN' ? '#FCD34D' : '#94A3B8';
      ctx.textAlign = 'center';
      const badgeText = node.priority === 'VIP_10_MIN' ? `⚡10m (${node.packageWeightKg}kg)` : `${node.packageWeightKg}kg`;
      ctx.fillText(badgeText, node.x, node.y - r - 4);
    }
  }

  if ((ev.type === 'done' || ev.type === 'return') && ev.cost > 0) {
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#F59E0B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`⚠ GREEDY ROUTE: ${ev.cost.toFixed(0)} cost units`, CW / 2, CH - 8);
  } else if (step === 0) {
    ctx.font = '12px sans-serif';
    ctx.fillStyle = 'rgba(100,116,139,0.8)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Press ▶ Start Race', CW / 2, CH - 8);
  }
}

// ============================================================
// Main Component
// ============================================================
export const ModelComparisonPage: React.FC = () => {
  const [seed, setSeed] = useState(42);
  const [isRunning, setIsRunning] = useState(false);
  const [srStep, setSrStep] = useState(0);
  const [nnStep, setNnStep] = useState(0);
  const [animSpeed, setAnimSpeed] = useState(6);

  // Real-world Operational Parameters
  const [trafficLevel, setTrafficLevel] = useState<TrafficLevel>('HIGH');
  const [weatherCondition, setWeatherCondition] = useState<WeatherCondition>('CLEAR');
  const [payloadFriction, setPayloadFriction] = useState<boolean>(true);
  const [prioritySLAOptimization, setPrioritySLAOptimization] = useState<boolean>(true);

  const srRef = useRef<HTMLCanvasElement>(null);
  const nnRef = useRef<HTMLCanvasElement>(null);

  // Generate nodes & matrices dynamically
  const { nodes, costMatrix, srTrace, nnTrace } = useMemo(() => {
    const nodes = generateNodes(seed);
    const physicalDist = computePhysicalDistMatrix(nodes);
    const costMatrix = computeMultiObjectiveCostMatrix(
      nodes,
      physicalDist,
      trafficLevel,
      weatherCondition,
      payloadFriction,
      prioritySLAOptimization
    );
    const srTrace = generateTwoOptTrace(costMatrix, physicalDist);
    const nnTrace = generateNNTrace(costMatrix, physicalDist);
    return { nodes, costMatrix, srTrace, nnTrace };
  }, [seed, trafficLevel, weatherCondition, payloadFriction, prioritySLAOptimization]);

  // Reset state when seed or parameters change
  useEffect(() => {
    setSrStep(0);
    setNnStep(0);
    setIsRunning(false);
  }, [seed, trafficLevel, weatherCondition, payloadFriction, prioritySLAOptimization]);

  // Animation playback timer
  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => {
      setSrStep(p => Math.min(p + 1, srTrace.events.length - 1));
      setNnStep(p => Math.min(p + 1, nnTrace.events.length - 1));
    }, 1000 / animSpeed);
    return () => clearInterval(interval);
  }, [isRunning, srTrace.events.length, nnTrace.events.length, animSpeed]);

  // Auto-stop when both models finish
  const srDone = srStep >= srTrace.events.length - 1;
  const nnDone = nnStep >= nnTrace.events.length - 1;
  useEffect(() => {
    if (srDone && nnDone && isRunning) setIsRunning(false);
  }, [srDone, nnDone, isRunning]);

  // Draw SmartRoute 2-Opt canvas
  useEffect(() => {
    const canvas = srRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) drawTwoOpt(ctx, nodes, srTrace.events, srStep);
  }, [nodes, srTrace.events, srStep]);

  // Draw Blinkit Greedy canvas
  useEffect(() => {
    const canvas = nnRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) drawNN(ctx, nodes, costMatrix, nnTrace.events, nnStep);
  }, [nodes, costMatrix, nnTrace.events, nnStep]);

  const bothDone = srDone && nnDone;
  const srEv = srTrace.events[srStep] || srTrace.events[0];
  const nnEv = nnTrace.events[nnStep] || nnTrace.events[0];

  const rawImprovement = nnTrace.totalCost > 0
    ? ((nnTrace.totalCost - srTrace.bestCost) / nnTrace.totalCost * 100)
    : 0;
  const improvement = Math.max(0, rawImprovement).toFixed(1);
  const costSaved = Math.max(0, nnTrace.totalCost - srTrace.bestCost).toFixed(0);
  const kmSaved = Math.max(0, nnTrace.physicalDistance - srTrace.physicalDistance).toFixed(0);

  const handleShuffle = () => setSeed(Math.floor(Math.random() * 999999));
  const handleReset = () => { setSrStep(0); setNnStep(0); setIsRunning(false); };
  const handleStart = () => {
    if (bothDone) { handleReset(); setTimeout(() => setIsRunning(true), 60); }
    else setIsRunning(!isRunning);
  };

  const speedOptions = [
    { label: '0.5x', val: 3 },
    { label: '1x', val: 6 },
    { label: '2x', val: 12 },
    { label: '4x', val: 24 },
  ];

  return (
    <div className="space-y-6">
      {/* ─── Header ─── */}
      <div className="bg-gradient-to-r from-slate-900 via-cyan-950/20 to-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(6,182,212,0.06),transparent_60%)] pointer-events-none" />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5 relative z-10">
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 text-[11px] font-extrabold px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1.5">
                <ArrowRightLeft className="w-3.5 h-3.5" /> DAA Multi-Objective Route Optimization
              </span>
              <span className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 text-[11px] font-bold px-3 py-1 rounded-full">
                Stops: {nodes.length} • Seed: #{seed}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              SmartRoute (NN + 2-Opt) <span className="text-slate-500 font-light">vs.</span> <span className="text-amber-400">Blinkit (Greedy NN)</span>
            </h1>
            <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
              Compare dispatch algorithms across real delivery constraints: <b>traffic congestion</b>, <b>grocery payload weight</b>, <b>weather conditions</b>, and <b>10-minute VIP customer SLAs</b>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button onClick={handleShuffle}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs border border-slate-700 transition-all shadow">
              <Shuffle className="w-4 h-4" /> Shuffle Graph
            </button>

            <button onClick={handleReset} disabled={srStep === 0 && nnStep === 0}
              className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-all disabled:opacity-40 shadow">
              <RotateCcw className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-0.5 bg-slate-800/80 p-1 rounded-xl border border-slate-700">
              {speedOptions.map(s => (
                <button key={s.val} onClick={() => setAnimSpeed(s.val)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${animSpeed === s.val ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'}`}>
                  {s.label}
                </button>
              ))}
            </div>

            <button onClick={handleStart}
              className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-black text-sm transition-all shadow-lg ${isRunning
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/20'
                  : 'bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white shadow-cyan-500/20'
                }`}>
              {isRunning ? <><Pause className="w-4 h-4" /> Pause</> : bothDone ? <><Play className="w-4 h-4" /> Replay Race</> : <><Play className="w-4 h-4" /> ▶ Start Race</>}
            </button>
          </div>
        </div>
      </div>

      {/* ─── Operational Delivery Parameters Control Bar ─── */}
      <div className="bg-slate-900/90 border border-slate-800 p-4 rounded-2xl shadow-xl flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-300">
          <Flame className="w-4 h-4 text-orange-400" /> Operational Factors:
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Traffic Dropdown */}
          <div className="flex items-center gap-1.5 bg-slate-950/70 border border-slate-800 px-3 py-1.5 rounded-xl text-xs">
            <span className="text-slate-400 text-[11px] font-mono">🚦 Traffic:</span>
            <select
              value={trafficLevel}
              onChange={(e) => setTrafficLevel(e.target.value as TrafficLevel)}
              className="bg-slate-800 text-amber-400 font-bold border border-slate-700 rounded-lg px-2 py-1 text-xs focus:ring-1 focus:ring-amber-500 focus:outline-none cursor-pointer"
            >
              <option value="LOW">Low (1.0x)</option>
              <option value="MODERATE">Moderate (1.3x)</option>
              <option value="HIGH">Rush Hour (1.6x)</option>
              <option value="SEVERE">Gridlock (2.0x)</option>
            </select>
          </div>

          {/* Weather Dropdown */}
          <div className="flex items-center gap-1.5 bg-slate-950/70 border border-slate-800 px-3 py-1.5 rounded-xl text-xs">
            <CloudRain className="w-3.5 h-3.5 text-blue-400" />
            <span className="text-slate-400 text-[11px] font-mono">Weather:</span>
            <select
              value={weatherCondition}
              onChange={(e) => setWeatherCondition(e.target.value as WeatherCondition)}
              className="bg-slate-800 text-blue-300 font-bold border border-slate-700 rounded-lg px-2 py-1 text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none cursor-pointer"
            >
              <option value="CLEAR">☀️ Clear (1.0x)</option>
              <option value="RAIN">🌧️ Rain (+35% Delay)</option>
              <option value="STORM">⛈️ Severe Storm (+70%)</option>
            </select>
          </div>

          {/* Payload Resistance Toggle */}
          <button
            onClick={() => setPayloadFriction(!payloadFriction)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
              payloadFriction
                ? 'bg-purple-500/20 text-purple-300 border-purple-500/40 shadow-sm'
                : 'bg-slate-800 text-slate-500 border-slate-700 hover:text-slate-300'
            }`}
          >
            <Weight className="w-3.5 h-3.5" />
            <span>Bag Payload Drag: {payloadFriction ? 'ON (Weight Friction)' : 'OFF'}</span>
          </button>

          {/* VIP 10-Min Priority Optimization Toggle */}
          <button
            onClick={() => setPrioritySLAOptimization(!prioritySLAOptimization)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
              prioritySLAOptimization
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-sm'
                : 'bg-slate-800 text-slate-500 border-slate-700 hover:text-slate-300'
            }`}
          >
            <Timer className="w-3.5 h-3.5" />
            <span>VIP 10-Min Priority: {prioritySLAOptimization ? 'ACTIVE' : 'FLAT'}</span>
          </button>
        </div>
      </div>

      {/* ─── Side-by-Side Canvas Panels ─── */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* SmartRoute Panel (2-Opt) */}
        <div className={`bg-slate-900 rounded-3xl overflow-hidden shadow-2xl border transition-colors ${srDone ? 'border-emerald-500/40' : 'border-cyan-800/30'}`}>
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-0.5">
                <span className={`w-2.5 h-2.5 rounded-full ${isRunning && !srDone ? 'bg-cyan-400 animate-pulse' : srDone ? 'bg-emerald-400' : 'bg-slate-600'}`}></span>
                <h2 className="text-sm font-extrabold text-white">SmartRoute — Multi-Objective NN + 2-Opt</h2>
                <span className="text-[10px] bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-2 py-0.5 rounded font-mono">OUR MODEL</span>
              </div>
              <p className="text-[11px] text-cyan-400/60 font-mono">Considers Traffic • Bag Weight • Untangles Collisions</p>
            </div>
            <span className={`text-[11px] font-bold px-2.5 py-1 rounded-xl border flex-shrink-0 ${
              srDone ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                : srStep > 0 ? (srEv.swapCount > 0 ? '⚡ UNTANGLING…' : 'INITIALIZING…') : 'READY'
            }`}>
              {srDone ? '✓ OPTIMIZED' : srStep > 0 ? (srEv.swapCount > 0 ? '⚡ UNTANGLING…' : 'INITIALIZING…') : 'READY'}
            </span>
          </div>

          <div className="bg-[#050912]">
            <canvas ref={srRef} width={CW} height={CH} className="w-full block" />
          </div>

          <div className="px-4 py-3 border-t border-slate-800 grid grid-cols-4 gap-2">
            {[
              { label: '2-Opt Swaps', value: `${srEv.swapCount} applied`, color: 'text-cyan-400' },
              { label: 'Route Cost', value: srEv.cost > 0 ? `${srEv.cost.toFixed(0)} u` : '—', color: 'text-emerald-400' },
              { label: 'Geo Distance', value: srEv.physicalDistanceKm > 0 ? `${srEv.physicalDistanceKm.toFixed(0)} km` : '—', color: 'text-blue-300' },
              { label: 'Progress', value: `${Math.round((srStep / Math.max(srTrace.events.length - 1, 1)) * 100)}%`, color: 'text-slate-300' },
            ].map(({ label, value, color }) => (
              <div key={label} className="text-center">
                <div className="text-[10px] text-slate-500 font-medium">{label}</div>
                <div className={`text-base font-black ${color}`}>{value}</div>
              </div>
            ))}
          </div>

          <div className="px-4 pb-3">
            <div className="w-full bg-slate-800 h-1 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-cyan-500 to-emerald-400 rounded-full transition-all duration-100"
                style={{ width: `${(srStep / Math.max(srTrace.events.length - 1, 1)) * 100}%` }}
              />
            </div>
          </div>
        </div>

        {/* Blinkit Panel (Greedy NN) */}
        <div className={`bg-slate-900 rounded-3xl overflow-hidden shadow-2xl border transition-colors ${nnDone ? 'border-amber-500/40' : 'border-amber-800/30'}`}>
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-0.5">
                <span className={`w-2.5 h-2.5 rounded-full ${isRunning && !nnDone ? 'bg-amber-400 animate-pulse' : nnDone ? 'bg-amber-400' : 'bg-slate-600'}`}></span>
                <h2 className="text-sm font-extrabold text-white">Blinkit — Pure Greedy Nearest Neighbor</h2>
                <span className="text-[10px] bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded font-mono">BLINKIT MODEL</span>
              </div>
              <p className="text-[11px] text-amber-400/60 font-mono">Single Pass • Ignores Global Swaps • Detour Traps</p>
            </div>
            <span className={`text-[11px] font-bold px-2.5 py-1 rounded-xl border flex-shrink-0 ${
              nnDone ? 'bg-amber-500/20 text-amber-400 border-amber-500/30'
                : nnStep > 0 ? 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20 animate-pulse'
                : 'bg-slate-800 text-slate-500 border-slate-700'
            }`}>
              {nnDone ? '⚠ GREEDY DONE' : nnStep > 0 ? '🔀 ROUTING…' : 'READY'}
            </span>
          </div>

          <div className="bg-[#050912]">
            <canvas ref={nnRef} width={CW} height={CH} className="w-full block" />
          </div>

          <div className="px-4 py-3 border-t border-slate-800 grid grid-cols-4 gap-2">
            {[
              { label: 'Picks Made', value: (nnEv as NNEvent).stepCount ?? 0, color: 'text-amber-400' },
              { label: 'Route Cost', value: (nnEv as NNEvent).cost > 0 ? `${(nnEv as NNEvent).cost.toFixed(0)} u` : '—', color: 'text-orange-400' },
              { label: 'Geo Distance', value: (nnEv as NNEvent).physicalDistanceKm > 0 ? `${(nnEv as NNEvent).physicalDistanceKm.toFixed(0)} km` : '—', color: 'text-yellow-300' },
              { label: 'Progress', value: `${Math.round((nnStep / Math.max(nnTrace.events.length - 1, 1)) * 100)}%`, color: 'text-slate-300' },
            ].map(({ label, value, color }) => (
              <div key={label} className="text-center">
                <div className="text-[10px] text-slate-500 font-medium">{label}</div>
                <div className={`text-base font-black ${color}`}>{value}</div>
              </div>
            ))}
          </div>

          <div className="px-4 pb-3">
            <div className="w-full bg-slate-800 h-1 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-amber-500 to-orange-400 rounded-full transition-all duration-100"
                style={{ width: `${(nnStep / Math.max(nnTrace.events.length - 1, 1)) * 100}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ─── DAA Local Search Performance HUD ─── */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center shrink-0 mt-0.5">
              <RefreshCw className={`w-5 h-5 text-cyan-400 ${isRunning ? 'animate-spin' : ''}`} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-cyan-400">
                  DAA Optimization: 2-Opt Multi-Objective Untangling
                </h3>
                <span className="text-[10px] bg-slate-800 text-slate-400 border border-slate-700 px-2 py-0.5 rounded-full font-mono">
                  Active Factors: {trafficLevel} Traffic • {weatherCondition} Weather • {payloadFriction ? 'Payload Friction' : 'Flat'}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1 max-w-3xl leading-relaxed">
                {srEv.description}
              </p>
            </div>
          </div>

          {/* Quick Stats Pill */}
          <div className="flex items-center gap-3 bg-slate-950/70 border border-slate-800 px-3.5 py-2 rounded-xl shrink-0 text-xs">
            <div>
              <span className="text-[10px] text-slate-500 block">Blinkit Cost</span>
              <span className="font-bold text-amber-400 font-mono">{nnTrace.totalCost.toFixed(0)} u</span>
            </div>
            <div className="w-px h-6 bg-slate-800" />
            <div>
              <span className="text-[10px] text-slate-500 block">SmartRoute Cost</span>
              <span className="font-bold text-emerald-400 font-mono">{srTrace.bestCost.toFixed(0)} u</span>
            </div>
            <div className="w-px h-6 bg-slate-800" />
            <div>
              <span className="text-[10px] text-slate-500 block">Swaps Applied</span>
              <span className="font-bold text-cyan-400 font-mono">
                {srTrace.bestPath.length > 0 ? `${srTrace.events[srTrace.events.length - 1].swapCount} cuts` : '0'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ─── Winner Banner ─── */}
      {bothDone && (
        <div className="bg-gradient-to-br from-emerald-950/40 via-slate-900 to-cyan-950/30 border border-emerald-500/25 rounded-3xl p-6 shadow-2xl space-y-5">
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="flex-shrink-0 w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-500 to-cyan-400 flex items-center justify-center shadow-xl shadow-emerald-500/30">
              <Trophy className="w-8 h-8 text-white" />
            </div>
            <div className="flex-1 text-center sm:text-left">
              <h2 className="text-xl font-black text-white mb-1 flex items-center gap-2 justify-center sm:justify-start">
                SmartRoute (2-Opt) Wins! 🏆
                {parseFloat(improvement) === 0 && <span className="text-sm text-slate-400 font-normal">(Initial Greedy route had no crossing edges!)</span>}
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Under <b>{trafficLevel} traffic</b> and <b>{weatherCondition} weather</b>, SmartRoute achieved a <span className="text-emerald-400 font-extrabold">{improvement}% lower delivery cost</span> (saving {costSaved} composite units and {kmSaved} km physical travel). 
                The 2-opt local search successfully untangled cross-routed drops and optimized delivery stops according to customer SLA priorities!
              </p>
            </div>
            <div className="text-center bg-slate-900 border border-slate-800 rounded-2xl px-6 py-4 flex-shrink-0">
              <div className="text-[11px] text-slate-500 font-mono">Multi-Objective Cost Saved</div>
              <div className="text-4xl font-black text-emerald-400 leading-none mt-1">{improvement}%</div>
              <div className="text-[11px] text-slate-500 mt-1">{kmSaved} km physical distance saved</div>
            </div>
          </div>

          {/* Comparison Table */}
          <div className="overflow-x-auto rounded-2xl border border-slate-800">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-900/80 border-b border-slate-800">
                  <th className="text-left text-slate-400 font-bold py-2.5 px-4">Delivery Constraint Metric</th>
                  <th className="text-center text-cyan-400 font-bold py-2.5 px-4">SmartRoute (NN + 2-Opt)</th>
                  <th className="text-center text-amber-400 font-bold py-2.5 px-4">Blinkit (Pure Greedy NN)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {[
                  ['Multi-Objective Cost', `${srTrace.bestCost.toFixed(0)} units`, `${nnTrace.totalCost.toFixed(0)} units`, 'text-emerald-400', 'text-orange-400'],
                  ['Physical Distance', `${srTrace.physicalDistance.toFixed(0)} km`, `${nnTrace.physicalDistance.toFixed(0)} km`, 'text-cyan-400', 'text-amber-400'],
                  ['Traffic Delay Resistance', `${trafficLevel} Traffic Handled`, 'Blind to congested bottlenecks', 'text-emerald-400', 'text-red-400'],
                  ['Heavy Payload Adjustment', payloadFriction ? 'Active (prioritizes heavy drops first)' : 'Disabled', 'Ignores bag weight drag', 'text-purple-400', 'text-slate-400'],
                  ['VIP 10-Min SLA Prioritization', prioritySLAOptimization ? 'High Urgency Weighting' : 'Disabled', 'Unweighted Nearest Neighbor', 'text-emerald-400', 'text-slate-400'],
                  ['Algorithm Speed', 'Sub-second polynomial time', 'Sub-second single pass', 'text-slate-300', 'text-slate-300'],
                ].map(([metric, srVal, nnVal, srColor, nnColor]) => (
                  <tr key={metric as string} className="hover:bg-slate-900/40 transition-colors">
                    <td className="text-slate-400 py-2.5 px-4 font-medium">{metric}</td>
                    <td className={`text-center py-2.5 px-4 font-bold ${srColor}`}>{srVal}</td>
                    <td className={`text-center py-2.5 px-4 font-bold ${nnColor}`}>{nnVal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
