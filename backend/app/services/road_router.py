import os
import json
import urllib.request
import urllib.parse
from typing import List, Tuple, Dict, Any
from app.services.distance_matrix import haversine_distance_km

CACHE_FILE = os.path.join(os.path.dirname(__file__), "road_cache.json")
_MEMORY_CACHE: Dict[str, Tuple[List[List[float]], float]] = {}

def _load_disk_cache():
    global _MEMORY_CACHE
    if os.path.exists(CACHE_FILE):
        try:
            with open(CACHE_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                _MEMORY_CACHE.update(data)
        except Exception as e:
            print(f"Failed to load road cache: {e}")

def _save_disk_cache():
    try:
        with open(CACHE_FILE, "w", encoding="utf-8") as f:
            json.dump(_MEMORY_CACHE, f)
    except Exception as e:
        print(f"Failed to save road cache: {e}")

_load_disk_cache()

def get_road_segment(lat1: float, lng1: float, lat2: float, lng2: float) -> Tuple[List[List[float]], float]:
    """
    Fetch exact driving road geometry (lat, lng points) and driving distance between two coordinates
    using the free OpenStreetMap OSRM routing service with caching and fallback.
    """
    key = f"{round(lat1, 4)},{round(lng1, 4)}_{round(lat2, 4)},{round(lng2, 4)}"
    if key in _MEMORY_CACHE:
        coords, dist = _MEMORY_CACHE[key]
        return coords, dist

    # Same location check
    if abs(lat1 - lat2) < 0.0001 and abs(lng1 - lng2) < 0.0001:
        return [[lat1, lng1]], 0.0

    url = (
        f"https://router.project-osrm.org/route/v1/driving/"
        f"{lng1},{lat1};{lng2},{lat2}"
        f"?overview=full&geometries=geojson"
    )

    try:
        req = urllib.request.Request(url, headers={"User-Agent": "QuickRoute_DAA/1.0"})
        with urllib.request.urlopen(req, timeout=4.0) as response:
            if response.status == 200:
                data = json.loads(response.read().decode())
                if data.get("routes") and len(data["routes"]) > 0:
                    route = data["routes"][0]
                    # GeoJSON coordinates are [longitude, latitude], invert to [lat, lng]
                    raw_coords = route["geometry"]["coordinates"]
                    latlng_coords = [[round(pt[1], 6), round(pt[0], 6)] for pt in raw_coords]
                    road_dist_km = round(route["distance"] / 1000.0, 3)

                    _MEMORY_CACHE[key] = (latlng_coords, road_dist_km)
                    _save_disk_cache()
                    return latlng_coords, road_dist_km
    except Exception as e:
        # Fallback to direct geodesic line if network or OSRM is unreachable
        pass

    fallback_dist = round(haversine_distance_km(lat1, lng1, lat2, lng2) * 1.3, 3)  # 1.3x road detour factor
    fallback_coords = [[lat1, lng1], [lat2, lng2]]
    return fallback_coords, fallback_dist


def get_multi_stop_road_route(stops: List[Tuple[float, float]]) -> Tuple[List[List[float]], float, List[int]]:
    """
    Stitches together road geometries across an ordered list of delivery stops:
    Returns:
      - full_road_coords: List of [lat, lng] along actual roads
      - total_road_dist_km: Total driving distance in km
      - stop_indices: List of waypoint indices in full_road_coords where each stop is located
    """
    if len(stops) < 2:
        return [[s[0], s[1]] for s in stops], 0.0, [0]

    full_coords: List[List[float]] = []
    total_dist = 0.0
    stop_indices = [0]

    for i in range(len(stops) - 1):
        p1 = stops[i]
        p2 = stops[i + 1]
        seg_coords, seg_dist = get_road_segment(p1[0], p1[1], p2[0], p2[1])
        total_dist += seg_dist

        if not full_coords:
            full_coords.extend(seg_coords)
        else:
            # Avoid repeating the boundary point
            full_coords.extend(seg_coords[1:])

        stop_indices.append(len(full_coords) - 1)

    return full_coords, round(total_dist, 2), stop_indices
