#pragma once
#include <chrono>
#include <cstdlib>
#include <cstdio>
#include <thread>
#include <vector>
#include <algorithm>
#include <string>

// Offscreen deadline check. Includes wake-up delay and GPU completion.
// Keep absolute deadlines: a late frame cannot move the next deadline.
class Cadence {
    using Clock = std::chrono::steady_clock;
    bool paced = std::getenv("MV_BENCH_PACED") && std::string(std::getenv("MV_BENCH_PACED"))=="1";
    Clock::time_point origin, target;
    std::vector<double> response;
public:
    static int hz() {
        static const int rate = [] {
            const char* value = std::getenv("MV_BENCH_HZ");
            if (!value) return 144;
            char* end;
            long n = std::strtol(value, &end, 10);
            if (*end || n < 60 || n > 480) std::exit(2);
            return static_cast<int>(n);
        }();
        return rate;
    }
    static int count() {
        const char *value = std::getenv("MV_BENCH_FRAMES");
        if (!value) return 240;
        char *end;
        long n = std::strtol(value, &end, 10);
        if (*end || n < 100 || n > 100000) std::exit(2);
        return static_cast<int>(n);
    }
    Cadence() { response.reserve(count()); }
    void begin() {
        if (!paced) return;
        if (response.empty()) origin = Clock::now();
        target = origin + std::chrono::nanoseconds(response.size()*1000000000LL/hz());
        std::this_thread::sleep_until(target);
    }
    void finish() {
        if (paced) response.push_back(std::chrono::duration<double,std::milli>(Clock::now()-target).count());
    }
    void report() {
        if (!paced) return;
        std::sort(response.begin(), response.end());
        auto n = response.size();
        auto late = response.end()-std::upper_bound(response.begin(), response.end(),1000./hz());
        std::printf("%dHz scheduled-to-complete p50=%.3f p95=%.3f p99=%.3f max=%.3f ms late=%td/%zu\n",
            hz(), response[(50*n-1)/100], response[(95*n-1)/100], response[(99*n-1)/100], response.back(), late, n);
    }
};
