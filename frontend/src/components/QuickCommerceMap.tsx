import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import type {
  DarkStore,
  CustomerOrder,
  RiderDispatchPlan,
} from '../types';
import { Play, Pause, RotateCcw, Clock, Truck, CheckCircle2, Zap } from 'lucide-react';

interface QuickCommerceMapProps {
  darkStores: DarkStore[];
  orders: CustomerOrder[];
  dispatches: RiderDispatchPlan[];
  onMapClick?: (lat: number, lng: number) => void;
  isSimulating?: boolean;
  setIsSimulating?: (sim: boolean) => void;
  simulationProgress?: number;
  setSimulationProgress?: (val: number | ((prev: number) => number)) => void;
  speedMultiplier?: number;
  setSpeedMultiplier?: (speed: number) => void;
}

// ============================================================
// Geodesic Math Utilities
// ============================================================

const haversineDist = (p1: [number, number], p2: [number, number]): number => {
  const R = 6371; // km
  const dLat = ((p2[0] - p1[0]) * Math.PI) / 180;
  const dLng = ((p2[1] - p1[1]) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((p1[0] * Math.PI) / 180) *
      Math.cos((p2[0] * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const calculateHeading = (p1: [number, number], p2: [number, number]): number => {
  const lat1 = (p1[0] * Math.PI) / 180;
  const lat2 = (p2[0] * Math.PI) / 180;
  const dLng = ((p2[1] - p1[1]) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
};

// ============================================================
// Custom High-Fidelity Leaflet DivIcons
// ============================================================

const createHubIcon = (store: DarkStore) => L.divIcon({
  className: 'custom-hub-icon',
  html: `<div style="
    background: linear-gradient(135deg, #0F172A, #1E293B);
    color: #F8FAFC;
    padding: 5px 9px;
    border-radius: 12px;
    border: 2px solid #F59E0B;
    box-shadow: 0 0 20px rgba(245, 158, 11, 0.7);
    font-size: 11px;
    font-weight: 800;
    font-family: sans-serif;
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    transform: translate(-50%, -50%);
  ">
    <span style="background: #F59E0B; color: #000; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px;">🏬</span>
    <span>${store.code}</span>
  </div>`,
  iconSize: [120, 34],
  iconAnchor: [60, 17],
});

const createCustomerIcon = (
  order: CustomerOrder,
  isDelivered: boolean,
  activeTargetInfo?: { riderName: string; avatar: string; color: string }
) => {
  const isVip = order.priority === 'VIP_10_MIN';
  const isActive = !!activeTargetInfo;

  let borderColor = isVip ? '#EF4444' : '#3B82F6';
  let badgeText = isVip ? '⚡ 10m SLA' : '📦 20m';
  let badgeBg = isVip ? '#EF4444' : '#3B82F6';
  let badgeColor = '#FFFFFF';
  let pulseClass = '';

  if (isDelivered) {
    borderColor = '#10B981';
    badgeText = '✓ DELIVERED';
    badgeBg = '#10B981';
    badgeColor = '#FFFFFF';
  } else if (isActive) {
    borderColor = activeTargetInfo.color || '#06B6D4';
    badgeText = `⚡ ARRIVING (${activeTargetInfo.avatar})`;
    badgeBg = activeTargetInfo.color || '#06B6D4';
    badgeColor = '#000000';
    pulseClass = 'active-target-pulse';
  }

  return L.divIcon({
    className: 'custom-customer-icon',
    html: `<div class="${pulseClass}" style="
      background: #0F172A;
      color: #FFFFFF;
      padding: 3px 7px;
      border-radius: 10px;
      border: 1.5px solid ${borderColor};
      box-shadow: 0 0 14px ${borderColor}99;
      font-size: 10px;
      font-family: sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      white-space: nowrap;
      transform: translate(-50%, -50%);
      transition: all 0.25s ease;
    ">
      <div style="display: flex; align-items: center; gap: 4px;">
        <span style="background: ${badgeBg}; color: ${badgeColor}; padding: 1px 5px; border-radius: 4px; font-weight: 800; font-size: 9px;">${badgeText}</span>
      </div>
      <span style="font-weight: 600; font-size: 9px; color: #CBD5E1; max-width: 95px; overflow: hidden; text-overflow: ellipsis;">${order.customer_name}</span>
    </div>`,
    iconSize: [110, 34],
    iconAnchor: [55, 17],
  });
};

const createRiderScooterIcon = (rider: RiderDispatchPlan, headingDeg: number = 0) => {
  return L.divIcon({
    className: 'custom-scooter-icon',
    html: `
      <div style="
        position: relative;
        width: 44px;
        height: 44px;
        display: flex;
        align-items: center;
        justify-content: center;
      ">
        <!-- Directional Pointer Arrow pointing in vehicle heading -->
        <div style="
          position: absolute;
          width: 44px;
          height: 44px;
          display: flex;
          align-items: center;
          justify-content: center;
          transform: rotate(${headingDeg}deg);
          transition: transform 0.12s linear;
        ">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="${rider.color}" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(0 0 10px ${rider.color});">
            <polygon points="12 2 19 21 12 17 5 21 12 2"></polygon>
          </svg>
        </div>
        <!-- Center Rider Avatar Badge -->
        <div style="
          position: relative;
          z-index: 2;
          background: #0B0F19;
          color: #FFFFFF;
          width: 24px;
          height: 24px;
          border-radius: 50%;
          border: 2px solid ${rider.color};
          box-shadow: 0 0 12px ${rider.color};
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 10px;
          font-weight: 800;
          font-family: monospace;
        ">
          ${rider.avatar || '⚡'}
        </div>
      </div>
    `,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
};

// ============================================================
// Leaflet Map Utility Helpers
// ============================================================

function MapClickHandler({ onMapClick }: { onMapClick?: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      if (onMapClick) {
        onMapClick(e.latlng.lat, e.latlng.lng);
      }
    },
  });
  return null;
}

function MapAutoBounds({ bounds }: { bounds: L.LatLngBoundsExpression | null }) {
  const map = useMap();
  useEffect(() => {
    if (bounds) {
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
    }
  }, [bounds, map]);
  return null;
}

function MapInvalidator() {
  const map = useMap();
  useEffect(() => {
    map.invalidateSize();
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 250);
    return () => clearTimeout(timer);
  }, [map]);
  return null;
}

// ============================================================
// Main QuickCommerceMap Component
// ============================================================

export const QuickCommerceMap: React.FC<QuickCommerceMapProps> = ({
  darkStores,
  orders,
  dispatches,
  onMapClick,
  isSimulating: externalIsSimulating,
  setIsSimulating: externalSetIsSimulating,
  simulationProgress: externalProgress,
  setSimulationProgress: externalSetProgress,
  speedMultiplier: externalSpeed,
  setSpeedMultiplier: externalSetSpeed,
}) => {
  // Internal animation state to ensure buttery 60fps without choking parent component
  const [internalProgress, setInternalProgress] = useState<number>(0);
  const [internalIsPlaying, setInternalIsPlaying] = useState<boolean>(true);
  const [internalSpeed, setInternalSpeed] = useState<number>(1);

  const animFrameRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number | null>(null);

  // Sync external controls when parent triggers reset or play
  useEffect(() => {
    if (externalProgress !== undefined) {
      setInternalProgress(externalProgress);
    }
  }, [externalProgress]);

  useEffect(() => {
    if (externalIsSimulating !== undefined) {
      setInternalIsPlaying(externalIsSimulating);
    }
  }, [externalIsSimulating]);

  useEffect(() => {
    if (externalSpeed !== undefined) {
      setInternalSpeed(externalSpeed);
    }
  }, [externalSpeed]);

  const isPlaying = internalIsPlaying;
  const progress = internalProgress;
  const speed = internalSpeed;

  const updateProgress = useCallback((val: number | ((prev: number) => number)) => {
    setInternalProgress(val);
  }, []);

  const updateIsPlaying = useCallback((play: boolean) => {
    setInternalIsPlaying(play);
    if (externalSetIsSimulating) {
      externalSetIsSimulating(play);
    }
  }, [externalSetIsSimulating]);

  const updateSpeed = useCallback((s: number) => {
    setInternalSpeed(s);
    if (externalSetSpeed) {
      externalSetSpeed(s);
    }
  }, [externalSetSpeed]);

  // Initial map center at Pune (Shivajinagar)
  const defaultCenter: [number, number] = [18.5308, 73.8475];

  // Compute all points to set map bounds
  const mapBounds: L.LatLngBoundsExpression | null = useMemo(() => {
    const pts: [number, number][] = [];
    darkStores.forEach(ds => pts.push([ds.latitude, ds.longitude]));
    orders.forEach(o => pts.push([o.latitude, o.longitude]));
    if (pts.length === 0) return null;
    return pts;
  }, [darkStores, orders]);

  // Compute route distance & cumulative distances for each dispatched rider
  const riderRouteStats = useMemo(() => {
    return dispatches.map(d => {
      const waypoints = d.route_latlngs || [];
      if (waypoints.length < 2) {
        return { totalDist: 0, cumulativeDists: [0], waypoints };
      }
      const cum: number[] = [0];
      let sum = 0;
      for (let i = 0; i < waypoints.length - 1; i++) {
        const dist = haversineDist(waypoints[i], waypoints[i + 1]);
        sum += dist;
        cum.push(sum);
      }
      return { totalDist: sum, cumulativeDists: cum, waypoints };
    });
  }, [dispatches]);

  // Fleet total route distance
  const totalFleetDist = useMemo(() => {
    return riderRouteStats.reduce((acc, curr) => acc + curr.totalDist, 0);
  }, [riderRouteStats]);

  // Max estimated trip duration in minutes across all riders
  const maxEstimatedMinutes = useMemo(() => {
    if (dispatches.length === 0) return 10;
    return Math.max(...dispatches.map(d => d.estimated_trip_min || 10));
  }, [dispatches]);

  // Reset & Auto-play whenever new dispatches arrive
  useEffect(() => {
    if (dispatches.length > 0) {
      updateProgress(0);
      updateIsPlaying(true);
      lastTimeRef.current = null;
    }
  }, [dispatches]);

  // Smooth continuous requestAnimationFrame loop (15 seconds base per trip at 1x)
  useEffect(() => {
    if (!isPlaying || dispatches.length === 0) {
      lastTimeRef.current = null;
      return;
    }

    const tick = (now: number) => {
      if (lastTimeRef.current !== null) {
        const dt = (now - lastTimeRef.current) / 1000; // seconds
        const increment = (dt / 15.0) * speed;
        updateProgress(prev => {
          const next = prev + increment;
          if (next >= 1.0) {
            updateIsPlaying(false);
            return 1.0;
          }
          return next;
        });
      }
      lastTimeRef.current = now;
      animFrameRef.current = requestAnimationFrame(tick);
    };

    animFrameRef.current = requestAnimationFrame(tick);
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isPlaying, dispatches, speed, updateIsPlaying, updateProgress]);

  // Compute live interpolated position, heading, traversed trail, and stop states for every rider
  const { riderStates, completedOrderIds, activeTargetOrders } = useMemo(() => {
    const states: {
      rider: RiderDispatchPlan;
      pos: [number, number];
      heading: number;
      traversedCoords: [number, number][];
      remainingCoords: [number, number][];
      currentStopName: string;
      distCoveredKm: number;
    }[] = [];

    const completed = new Set<string>();
    const activeTargets = new Map<string, { riderName: string; avatar: string; color: string }>();

    dispatches.forEach((d, rIdx) => {
      const stats = riderRouteStats[rIdx];
      if (!stats || stats.waypoints.length < 2) return;

      const { totalDist, cumulativeDists, waypoints } = stats;
      const targetDist = Math.max(0, Math.min(totalDist, progress * totalDist));

      // Find segment index where cumulativeDists[i] <= targetDist <= cumulativeDists[i+1]
      let segIdx = 0;
      for (let i = 0; i < cumulativeDists.length - 1; i++) {
        if (targetDist >= cumulativeDists[i]) {
          segIdx = i;
        }
      }

      let currentPos: [number, number];
      let heading = 0;

      if (segIdx >= waypoints.length - 1) {
        currentPos = waypoints[waypoints.length - 1];
        if (waypoints.length >= 2) {
          heading = calculateHeading(waypoints[waypoints.length - 2], currentPos);
        }
      } else {
        const p1 = waypoints[segIdx];
        const p2 = waypoints[segIdx + 1];
        const segLen = cumulativeDists[segIdx + 1] - cumulativeDists[segIdx];
        const frac = segLen > 0.00001 ? (targetDist - cumulativeDists[segIdx]) / segLen : 0;

        const lat = p1[0] + (p2[0] - p1[0]) * frac;
        const lng = p1[1] + (p2[1] - p1[1]) * frac;
        currentPos = [lat, lng];
        heading = calculateHeading(p1, p2);
      }

      // Build Traversed Path (p0 -> ... -> pSegIdx -> currentPos)
      const traversed: [number, number][] = [];
      for (let i = 0; i <= segIdx && i < waypoints.length; i++) {
        traversed.push(waypoints[i]);
      }
      traversed.push(currentPos);

      // Build Remaining Path (currentPos -> pSegIdx+1 -> ... -> pEnd)
      const remaining: [number, number][] = [currentPos];
      for (let i = segIdx + 1; i < waypoints.length; i++) {
        remaining.push(waypoints[i]);
      }

      // Determine customer order status:
      // In waypoints: index 0 is Hub, indices 1..N are orders, index N+1 is Hub
      const ordersList = d.orders || [];

      // Completed orders: any order whose drop index has been physically reached
      ordersList.forEach((ord, ordIdx) => {
        const orderWaypointIdx = ordIdx + 1;
        if (segIdx >= orderWaypointIdx || progress >= 1.0) {
          completed.add(ord.order_id);
        }
      });

      // Active Target: the destination order the rider is currently traveling toward
      let currentStopName = d.hub_name;
      if (segIdx < ordersList.length) {
        const targetOrder = ordersList[segIdx];
        if (targetOrder) {
          currentStopName = targetOrder.customer_name;
          activeTargets.set(targetOrder.order_id, {
            riderName: d.rider_name,
            avatar: d.avatar,
            color: d.color,
          });
        }
      } else {
        currentStopName = `Returning to ${d.hub_name}`;
      }

      states.push({
        rider: d,
        pos: currentPos,
        heading,
        traversedCoords: traversed,
        remainingCoords: remaining,
        currentStopName,
        distCoveredKm: targetDist,
      });
    });

    return {
      riderStates: states,
      completedOrderIds: completed,
      activeTargetOrders: activeTargets,
    };
  }, [dispatches, riderRouteStats, progress]);

  const handleReset = () => {
    updateIsPlaying(false);
    updateProgress(0);
  };

  const handleSeek = (val: number) => {
    updateProgress(val);
    if (externalSetProgress) {
      externalSetProgress(val);
    }
  };

  // Stats calculation
  const totalCompletedOrders = completedOrderIds.size;
  const currentElapsedMinutes = (progress * maxEstimatedMinutes).toFixed(1);
  const currentTraveledKm = (progress * totalFleetDist).toFixed(1);

  return (
    <div
      className="relative w-full rounded-3xl overflow-hidden border border-slate-800 shadow-2xl bg-[#090D16]"
      style={{ width: '100%', height: '620px', minHeight: '620px', position: 'relative' }}
    >
      {/* Top HUD Controls Overlay Bar */}
      <div className="absolute top-4 left-4 right-4 z-[1000] bg-slate-900/95 backdrop-blur-md border border-slate-800 p-3 sm:p-3.5 rounded-2xl shadow-2xl flex flex-wrap items-center justify-between gap-3">
        {/* Playback Action Buttons */}
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            onClick={() => {
              if (!isPlaying && progress >= 1.0) {
                updateProgress(0);
              }
              updateIsPlaying(!isPlaying);
            }}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-md ${
              isPlaying
                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/20'
                : 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-white shadow-emerald-500/20'
            }`}
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
            <span>{isPlaying ? 'PAUSE RIDE' : progress >= 1.0 ? 'REPLAY FLEET' : 'START SIMULATION'}</span>
          </button>

          <button
            onClick={handleReset}
            title="Reset Simulation"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          {/* Speed Multipliers */}
          <div className="flex items-center bg-slate-950/80 rounded-xl p-1 border border-slate-800">
            <Zap className="w-3.5 h-3.5 text-slate-500 ml-1 hidden sm:inline" />
            {[0.5, 1, 2, 4].map(s => (
              <button
                key={s}
                onClick={() => updateSpeed(s)}
                className={`px-2 py-1 rounded-lg text-xs font-mono font-bold transition-all ${
                  speed === s
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>

        {/* Real-time Fleet Telemetry Stats */}
        <div className="flex flex-wrap items-center gap-3 sm:gap-5 text-xs font-mono">
          <div className="flex items-center gap-1.5 text-slate-300">
            <Clock className="w-4 h-4 text-cyan-400" />
            <span>Time: <strong className="text-white">{currentElapsedMinutes} / {maxEstimatedMinutes.toFixed(1)}m</strong></span>
          </div>

          <div className="flex items-center gap-1.5 text-slate-300">
            <Truck className="w-4 h-4 text-amber-400" />
            <span>Fleet: <strong className="text-amber-300">{currentTraveledKm} / {totalFleetDist.toFixed(1)} km</strong></span>
          </div>

          <div className="flex items-center gap-1.5 text-slate-300">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Delivered: <strong className="text-emerald-400">{totalCompletedOrders} / {orders.length}</strong></span>
          </div>
        </div>

        {/* Interactive Scrubber Slider Bar */}
        <div className="w-full flex items-center gap-3 pt-1">
          <input
            type="range"
            min="0"
            max="1"
            step="0.002"
            value={progress}
            onChange={(e) => handleSeek(parseFloat(e.target.value))}
            className="w-full h-2.5 bg-slate-950 rounded-lg appearance-none cursor-pointer accent-cyan-400 border border-slate-800"
          />
          <span className="text-[11px] font-mono text-cyan-400 min-w-[40px] text-right font-bold">
            {Math.round(progress * 100)}%
          </span>
        </div>
      </div>

      {/* Bottom Map Legend Badge */}
      <div className="absolute bottom-4 right-4 z-[1000] bg-slate-900/90 backdrop-blur-md border border-slate-800 p-2.5 rounded-xl shadow-lg text-[11px] text-slate-300 flex items-center gap-4 hidden md:flex">
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-amber-400 border border-white"></span>
          <span>Dark Store (Hub)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-red-500 border border-white"></span>
          <span>⚡ VIP 10-Min SLA</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-cyan-400 border border-white active-target-pulse"></span>
          <span>⚡ Active Target</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-emerald-400 border border-white"></span>
          <span>Delivered ✓</span>
        </div>
      </div>

      {/* Leaflet Map Canvas */}
      <MapContainer
        center={defaultCenter}
        zoom={13}
        style={{ width: '100%', height: '100%', minHeight: '620px' }}
        zoomControl={true}
      >
        <MapInvalidator />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <MapAutoBounds bounds={mapBounds} />
        <MapClickHandler onMapClick={onMapClick} />

        {/* Dynamic Traversed (Solid Glowing) & Remaining (Dashed) Paths per Rider */}
        {riderStates.map((rs, idx) => (
          <React.Fragment key={`rider-trail-${idx}`}>
            {/* Traversed Path: Solid Glowing Trail Behind Rider */}
            {rs.traversedCoords.length > 1 && (
              <Polyline
                positions={rs.traversedCoords}
                pathOptions={{
                  color: rs.rider.color,
                  weight: 5,
                  opacity: 0.95,
                }}
              />
            )}

            {/* Remaining Path: Dashed Upcoming Route */}
            {rs.remainingCoords.length > 1 && (
              <Polyline
                positions={rs.remainingCoords}
                pathOptions={{
                  color: rs.rider.color,
                  weight: 3,
                  opacity: 0.4,
                  dashArray: '6, 8',
                }}
              />
            )}
          </React.Fragment>
        ))}

        {/* Dark Stores (Hubs) */}
        {darkStores.map(ds => (
          <Marker
            key={ds.id}
            position={[ds.latitude, ds.longitude]}
            icon={createHubIcon(ds)}
          >
            <Popup>
              <div className="p-2 text-slate-900 font-sans min-w-[200px]">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xl">🏬</span>
                  <div>
                    <h4 className="font-extrabold text-xs text-slate-950">{ds.name}</h4>
                    <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded">
                      {ds.code}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-slate-600 space-y-1 mt-2 border-t pt-2">
                  <p>📦 Inventory: <b>{ds.inventory_items} items in stock</b></p>
                  <p>⏱️ Avg Packing Time: <b>{ds.avg_packing_time_min} mins</b></p>
                  <p>🎯 Delivery Radius: <b>{ds.service_radius_km} km</b></p>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}

        {/* Customer Orders with Dynamic States: Delivered, Active Target, or Pending SLA */}
        {orders.map(order => {
          const isDelivered = completedOrderIds.has(order.id);
          const activeTargetInfo = activeTargetOrders.get(order.id);

          return (
            <Marker
              key={order.id}
              position={[order.latitude, order.longitude]}
              icon={createCustomerIcon(order, isDelivered, activeTargetInfo)}
            >
              <Popup>
                <div className="p-2 text-slate-900 font-sans min-w-[210px]">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <h4 className="font-bold text-xs text-slate-950">{order.customer_name}</h4>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      isDelivered
                        ? 'bg-emerald-100 text-emerald-800'
                        : activeTargetInfo
                        ? 'bg-cyan-100 text-cyan-800'
                        : order.priority === 'VIP_10_MIN'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-blue-100 text-blue-700'
                    }`}>
                      {isDelivered
                        ? '✓ Delivered'
                        : activeTargetInfo
                        ? `⚡ Approaching (${activeTargetInfo.riderName})`
                        : order.priority === 'VIP_10_MIN'
                        ? '⚡ 10-Min SLA'
                        : '20-Min SLA'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mb-2">{order.address}</p>

                  <div className="bg-slate-50 p-2 rounded-lg text-[11px] text-slate-700 space-y-1 mb-2">
                    <p className="font-semibold text-slate-900">Items Ordered:</p>
                    <ul className="list-disc list-inside text-[10px] text-slate-600">
                      {order.items.map((it, i) => (
                        <li key={i}>{it}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex justify-between items-center text-[10px] text-slate-600 border-t pt-2">
                    <span>Weight: <b>{order.weight_kg} kg</b></span>
                    <span>Value: <b>₹{order.order_value_inr}</b></span>
                  </div>

                  {order.estimated_arrival_min && (
                    <div className={`mt-2 p-1.5 rounded text-[11px] font-semibold text-center ${
                      order.is_on_time ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                    }`}>
                      {order.is_on_time ? '✓ On-Time Arrival' : '⚠️ Late Delivery Risk'}: {order.estimated_arrival_min} mins
                    </div>
                  )}
                </div>
              </Popup>
            </Marker>
          );
        })}

        {/* Animated Rider Vehicles with Heading Pointer & Avatar */}
        {riderStates.map((rs, idx) => (
          <Marker
            key={`rider-marker-${idx}`}
            position={rs.pos}
            icon={createRiderScooterIcon(rs.rider, rs.heading)}
          >
            <Popup>
              <div className="p-2 text-slate-900 font-sans min-w-[210px]">
                <div className="flex items-center gap-2 mb-1">
                  <span
                    className="w-8 h-8 rounded-full text-white font-bold flex items-center justify-center text-xs shadow-md"
                    style={{ background: rs.rider.color }}
                  >
                    {rs.rider.avatar}
                  </span>
                  <div>
                    <h4 className="font-bold text-xs">{rs.rider.rider_name}</h4>
                    <span className="text-[10px] text-amber-600 font-bold">
                      ⭐ {rs.rider.rating} Rating
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-slate-600 space-y-1 mt-2 border-t pt-2">
                  <p>🎯 Target: <b className="text-cyan-600">{rs.currentStopName}</b></p>
                  <p>🛵 Vehicle: <b>{rs.rider.vehicle_model}</b></p>
                  <p>🎒 Bag Load: <b>{rs.rider.total_load_kg} / {rs.rider.bag_max_weight_kg} kg</b> ({rs.rider.bag_utilization_percent}%)</p>
                  <p>📦 Orders: <b>{rs.rider.orders_count} stops</b></p>
                  <p>🛣️ Traveled: <b>{rs.distCoveredKm.toFixed(2)} / {rs.rider.route_distance_km} km</b></p>
                  <p>⏱️ Est. Trip Time: <b>{rs.rider.estimated_trip_min} mins</b></p>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
};
