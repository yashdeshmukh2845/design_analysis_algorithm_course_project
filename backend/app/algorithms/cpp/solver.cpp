/**
 * CS3101: Design and Analysis of Algorithms - Course Project Engine
 * =================================================================
 * High-Performance Native C++ Solver for Multi-Objective TSP & VRP
 * 
 * Course Units Mapped:
 *  - Unit I: Asymptotic Time & Space Complexity Analysis
 *  - Unit III: Dynamic Programming - Held-Karp Bitmask DP (O(N^2 * 2^N))
 *  - Unit IV: Greedy Strategy - Nearest Neighbor (O(N^2))
 *  - Unit VI: NP-Hardness & Heuristics - 2-Opt Local Search (O(K * N^2))
 *
 * Compilation:
 *   g++ -O3 -std=c++11 solver.cpp -o solver.exe
 */

#include <iostream>
#include <vector>
#include <string>
#include <cmath>
#include <chrono>
#include <algorithm>
#include <sstream>
#include <iomanip>
#include <cctype>

using namespace std;

// ============================================================
// Data Structures
// ============================================================

struct AlgorithmOutput {
    string algorithm;
    string complexity;
    vector<int> route;
    double cost;
    double distance_km;
    double travel_time_min;
    int nodes_explored;
    int nodes_pruned;
    double execution_time_ms;
    bool is_optimal;
};

// ============================================================
// Multi-Objective Cost Evaluator
// ============================================================

double evaluatePathCost(const vector<int>& path, const vector<vector<double>>& matrix) {
    double total = 0.0;
    for (size_t i = 0; i < path.size() - 1; ++i) {
        total += matrix[path[i]][path[i + 1]];
    }
    return total;
}

// ============================================================
// Unit IV: Greedy Nearest Neighbor Algorithm (O(N^2))
// ============================================================

vector<int> solveGreedyNN(
    const vector<vector<double>>& cost_mat,
    int n,
    bool return_to_depot,
    int& explored
) {
    vector<bool> visited(n, false);
    vector<int> tour;
    tour.reserve(n + 1);

    tour.push_back(0);
    visited[0] = true;

    while (tour.size() < (size_t)n) {
        int curr = tour.back();
        int best_next = -1;
        double min_c = 1e18;

        for (int next = 0; next < n; ++next) {
            if (!visited[next]) {
                explored++;
                if (cost_mat[curr][next] < min_c) {
                    min_c = cost_mat[curr][next];
                    best_next = next;
                }
            }
        }

        if (best_next != -1) {
            visited[best_next] = true;
            tour.push_back(best_next);
        } else {
            break;
        }
    }

    if (return_to_depot) {
        tour.push_back(0);
    }
    return tour;
}

// ============================================================
// Unit VI: 2-Opt Local Search Heuristic (O(N^2 + K * N^2))
// ============================================================

AlgorithmOutput solveTwoOpt(
    const vector<vector<double>>& cost_mat,
    const vector<vector<double>>& dist_mat,
    const vector<vector<double>>& time_mat,
    bool return_to_depot
) {
    auto t_start = chrono::high_resolution_clock::now();
    int n = cost_mat.size();
    int explored = 0;

    // Phase 1: Build initial tour with Greedy Nearest Neighbor (O(N^2))
    vector<int> tour = solveGreedyNN(cost_mat, n, return_to_depot, explored);
    double current_cost = evaluatePathCost(tour, cost_mat);

    // Phase 2: 2-Opt Edge-Exchange Local Search Loop (O(K * N^2))
    bool improved = true;
    int iterations = 0;
    const int max_iterations = 250;

    size_t end_bound = return_to_depot ? tour.size() - 1 : tour.size();

    while (improved && iterations < max_iterations) {
        improved = false;
        iterations++;
        double best_delta = 0.0;
        int best_i = -1, best_j = -1;

        for (size_t i = 1; i + 1 < end_bound; ++i) {
            for (size_t j = i + 1; j < end_bound; ++j) {
                explored++;

                // Evaluate swap delta using adjacent edge weights
                int u1 = tour[i - 1], v1 = tour[i];
                int u2 = tour[j], v2 = tour[j + 1];

                double old_edges = cost_mat[u1][v1] + cost_mat[u2][v2];
                double new_edges = cost_mat[u1][u2] + cost_mat[v1][v2];
                double delta = new_edges - old_edges;

                if (delta < -1e-5 && delta < best_delta) {
                    best_delta = delta;
                    best_i = i;
                    best_j = j;
                    improved = true;
                }
            }
        }

        if (improved && best_i != -1) {
            // Reverse sub-segment [best_i, best_j] in-place
            reverse(tour.begin() + best_i, tour.begin() + best_j + 1);
            current_cost += best_delta;
        }
    }

    auto t_end = chrono::high_resolution_clock::now();
    double exec_ms = chrono::duration<double, milli>(t_end - t_start).count();

    AlgorithmOutput out;
    out.algorithm = "Multi-Objective NN + 2-Opt";
    out.complexity = "O(N^2 + K*N^2) Multi-Objective Local Search";
    out.route = tour;
    out.cost = current_cost;
    out.distance_km = evaluatePathCost(tour, dist_mat);
    out.travel_time_min = evaluatePathCost(tour, time_mat);
    out.nodes_explored = explored;
    out.nodes_pruned = 0;
    out.execution_time_ms = exec_ms;
    out.is_optimal = false;
    return out;
}

// ============================================================
// Unit III: Held-Karp Bitmask Dynamic Programming (O(N^2 * 2^N))
// ============================================================

AlgorithmOutput solveHeldKarp(
    const vector<vector<double>>& cost_mat,
    const vector<vector<double>>& dist_mat,
    const vector<vector<double>>& time_mat
) {
    auto t_start = chrono::high_resolution_clock::now();
    int n = cost_mat.size();
    int num_subsets = 1 << n;
    int explored = 0;

    // dp[mask][u] = min cost visiting subset 'mask' ending at vertex 'u'
    vector<vector<double>> dp(num_subsets, vector<double>(n, 1e18));
    vector<vector<int>> parent(num_subsets, vector<int>(n, -1));

    // Base case: starting at depot 0
    dp[1][0] = 0.0;

    for (int mask = 1; mask < num_subsets; ++mask) {
        if (!(mask & 1)) continue; // Must contain start vertex 0

        for (int u = 0; u < n; ++u) {
            if (!(mask & (1 << u))) continue;
            if (dp[mask][u] >= 1e17) continue;

            for (int v = 0; v < n; ++v) {
                if (!(mask & (1 << v))) {
                    explored++;
                    int next_mask = mask | (1 << v);
                    double cand_cost = dp[mask][u] + cost_mat[u][v];
                    if (cand_cost < dp[next_mask][v]) {
                        dp[next_mask][v] = cand_cost;
                        parent[next_mask][v] = u;
                    }
                }
            }
        }
    }

    // Complete the cycle returning to depot 0
    int final_mask = (1 << n) - 1;
    double best_cycle = 1e18;
    int last_node = -1;

    for (int u = 1; u < n; ++u) {
        explored++;
        double cycle_cost = dp[final_mask][u] + cost_mat[u][0];
        if (cycle_cost < best_cycle) {
            best_cycle = cycle_cost;
            last_node = u;
        }
    }

    // Backtrack route
    vector<int> tour;
    int curr_mask = final_mask;
    int curr_u = last_node;

    tour.push_back(0); // Return depot
    while (curr_u != -1 && curr_u != 0) {
        tour.push_back(curr_u);
        int prev_u = parent[curr_mask][curr_u];
        curr_mask ^= (1 << curr_u);
        curr_u = prev_u;
    }
    tour.push_back(0); // Start depot
    reverse(tour.begin(), tour.end());

    auto t_end = chrono::high_resolution_clock::now();
    double exec_ms = chrono::duration<double, milli>(t_end - t_start).count();

    AlgorithmOutput out;
    out.algorithm = "Held-Karp Bitmask DP";
    out.complexity = "O(N^2 * 2^N) Dynamic Programming";
    out.route = tour;
    out.cost = best_cycle;
    out.distance_km = evaluatePathCost(tour, dist_mat);
    out.travel_time_min = evaluatePathCost(tour, time_mat);
    out.nodes_explored = explored;
    out.nodes_pruned = 0;
    out.execution_time_ms = exec_ms;
    out.is_optimal = true;
    return out;
}

// ============================================================
// Lightweight Standard C++ JSON Parser & Serializer
// ============================================================

void skipWhitespace(const string& s, size_t& pos) {
    while (pos < s.size() && isspace(s[pos])) pos++;
}

string parseJsonString(const string& s, size_t& pos) {
    skipWhitespace(s, pos);
    if (pos >= s.size() || s[pos] != '"') return "";
    pos++;
    string res = "";
    while (pos < s.size() && s[pos] != '"') {
        if (s[pos] == '\\' && pos + 1 < s.size()) {
            pos++;
        }
        res += s[pos++];
    }
    if (pos < s.size()) pos++; // Skip closing quote
    return res;
}

vector<vector<double>> parseJson2DArray(const string& s, size_t& pos) {
    skipWhitespace(s, pos);
    vector<vector<double>> mat;
    if (pos >= s.size() || s[pos] != '[') return mat;
    pos++; // Skip '['

    while (pos < s.size()) {
        skipWhitespace(s, pos);
        if (pos < s.size() && s[pos] == ']') {
            pos++;
            break;
        }
        if (s[pos] == '[') {
            pos++;
            vector<double> row;
            while (pos < s.size()) {
                skipWhitespace(s, pos);
                if (s[pos] == ']') {
                    pos++;
                    break;
                }
                size_t next_idx;
                double val = stod(s.substr(pos), &next_idx);
                row.push_back(val);
                pos += next_idx;
                skipWhitespace(s, pos);
                if (pos < s.size() && s[pos] == ',') pos++;
            }
            mat.push_back(row);
            skipWhitespace(s, pos);
            if (pos < s.size() && s[pos] == ',') pos++;
        } else {
            pos++;
        }
    }
    return mat;
}

// ============================================================
// Main Execution Interface
// ============================================================

int main(int argc, char* argv[]) {
    ios_base::sync_with_stdio(false);
    cin.tie(NULL);

    // Read full JSON string from standard input or arguments
    stringstream buffer;
    if (argc > 1) {
        buffer << argv[1];
    } else {
        buffer << cin.rdbuf();
    }

    string json_str = buffer.str();
    if (json_str.empty()) {
        cerr << "{\"error\": \"Empty JSON input\"}\n";
        return 1;
    }

    string algo = "Multi-Objective NN + 2-Opt";
    vector<vector<double>> cost_mat;
    vector<vector<double>> dist_mat;
    vector<vector<double>> time_mat;
    bool return_to_depot = true;

    // Parse simple JSON fields
    size_t pos = 0;
    while (pos < json_str.size()) {
        skipWhitespace(json_str, pos);
        if (pos >= json_str.size()) break;

        if (json_str[pos] == '"') {
            string key = parseJsonString(json_str, pos);
            skipWhitespace(json_str, pos);
            if (pos < json_str.size() && json_str[pos] == ':') pos++;
            skipWhitespace(json_str, pos);

            if (key == "algorithm") {
                algo = parseJsonString(json_str, pos);
            } else if (key == "cost_matrix") {
                cost_mat = parseJson2DArray(json_str, pos);
            } else if (key == "distance_matrix") {
                dist_mat = parseJson2DArray(json_str, pos);
            } else if (key == "time_matrix") {
                time_mat = parseJson2DArray(json_str, pos);
            } else if (key == "return_to_depot") {
                if (json_str.substr(pos, 4) == "true") {
                    return_to_depot = true;
                    pos += 4;
                } else if (json_str.substr(pos, 5) == "false") {
                    return_to_depot = false;
                    pos += 5;
                }
            } else {
                pos++;
            }
        } else {
            pos++;
        }
    }

    int n = cost_mat.size();
    if (n == 0) {
        cerr << "{\"error\": \"Invalid or empty cost matrix\"}\n";
        return 1;
    }

    if (dist_mat.empty()) dist_mat = cost_mat;
    if (time_mat.empty()) time_mat = cost_mat;

    AlgorithmOutput out;
    if (algo == "Held-Karp Bitmask DP" && n <= 18) {
        out = solveHeldKarp(cost_mat, dist_mat, time_mat);
    } else {
        out = solveTwoOpt(cost_mat, dist_mat, time_mat, return_to_depot);
    }

    // Format output JSON
    cout << fixed << setprecision(3);
    cout << "{\n";
    cout << "  \"algorithm\": \"" << out.algorithm << "\",\n";
    cout << "  \"complexity\": \"" << out.complexity << "\",\n";
    cout << "  \"cost\": " << out.cost << ",\n";
    cout << "  \"distance_km\": " << out.distance_km << ",\n";
    cout << "  \"travel_time_min\": " << out.travel_time_min << ",\n";
    cout << "  \"nodes_explored\": " << out.nodes_explored << ",\n";
    cout << "  \"nodes_pruned\": " << out.nodes_pruned << ",\n";
    cout << "  \"execution_time_ms\": " << out.execution_time_ms << ",\n";
    cout << "  \"is_optimal\": " << (out.is_optimal ? "true" : "false") << ",\n";
    cout << "  \"route\": [";
    for (size_t i = 0; i < out.route.size(); ++i) {
        cout << out.route[i];
        if (i + 1 < out.route.size()) cout << ", ";
    }
    cout << "]\n";
    cout << "}\n";

    return 0;
}
