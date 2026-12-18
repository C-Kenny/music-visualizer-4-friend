// projectM 4 version of renderer.cpp, same protocol: one trusted preset per
// process, each 512-sample planar stereo block on stdin requests one frame,
// reply "MLK2" with bottom-up BGRA pixels in the MV_MILK_SHM file (or "MLK1"
// plus the pixels on the pipe). Used as the phase 2 reference engine by
// tools/milkplay/triage (documentation/handoff/milkdrop_triage.md) and as
// the candidate upgrade from Debian's projectM 3.1.12.
//
// Difference from renderer.cpp: projectM 4 shows its idle logo when a preset
// fails to load, which would look like a working preset. A failed load prints
// "milkplay4: preset failed: <reason>" to stderr and exits with 5.
#include <SDL2/SDL.h>
#define GL_GLEXT_PROTOTYPES
#include <GL/gl.h>
#include <GL/glext.h>
#include <projectM-4/projectM.h>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <cstring>
#include <cstdint>
#include <vector>
#include <unistd.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/stat.h>

#ifndef GL_BGRA
#define GL_BGRA 0x80E1
#endif

static bool presetFailed = false;
// In-place preset switching, same protocol as renderer.cpp (MV_MILK_SWITCH).
static const char SWITCH_MARKER[16] = {'M','V','-','M','I','L','K','-','S','W','I','T','C','H','-','1'};

static void onPresetFailed(const char*, const char* message, void*) {
    presetFailed = true;
    std::fprintf(stderr, "milkplay4: preset failed: %s\n", message ? message : "(no reason)");
}

int main(int argc, char** argv) {
    const pid_t parent = getppid();
    if (parent == 1 || prctl(PR_SET_PDEATHSIG, SIGKILL) != 0 || getppid() != parent) return 8;
    const char* requested = std::getenv("MV_MILK_SIZE");
    const std::string size = requested ? requested : "";
    const int width = size == "3840x2160" ? 3840 : size == "2560x1440" ? 2560 :
                      size == "1920x1080" ? 1920 : size == "1280x720" ? 1280 : size == "960x540" ? 960 : 640;
    const int height = width * 9 / 16;
    rlimit noCore{0, 0};
    setrlimit(RLIMIT_CORE, &noCore);
    const int frameFd = dup(STDOUT_FILENO);
    fcntl(frameFd, F_SETPIPE_SZ, 1 << 20);
    FILE* frames = fdopen(frameFd, "wb");
    if (!frames || dup2(STDERR_FILENO, STDOUT_FILENO) < 0 || argc != 3 ||
        std::string(argv[2]) != "--stereo") return 2;
    if (SDL_setenv("SDL_VIDEODRIVER", "offscreen", 1) || SDL_Init(SDL_INIT_VIDEO)) return 3;
    // projectM 4 needs OpenGL 3.3 core.
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 3);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_CORE);
    auto window = SDL_CreateWindow("milkplay4", 0, 0, width, height,
                                   SDL_WINDOW_OPENGL | SDL_WINDOW_HIDDEN);
    if (!window || !SDL_GL_CreateContext(window)) return 4;

    projectm_handle player = projectm_create();
    if (!player) return 4;
    projectm_set_window_size(player, width, height);
    projectm_set_fps(player, 60);
    projectm_set_preset_duration(player, 1e9);
    projectm_set_hard_cut_enabled(player, false);
    projectm_set_preset_locked(player, true);
    projectm_set_preset_switch_failed_event_callback(player, onPresetFailed, nullptr);

    // Textures: the fetched pack (MV_MILK_DATA/textures) and the preset's own
    // folder, so packs that keep images beside their presets work.
    const std::string presetPath = argv[1];
    const size_t slash = presetPath.find_last_of('/');
    const std::string presetDir = slash == std::string::npos ? "." : presetPath.substr(0, slash);
    std::string packDir;
    if (const char* dataDir = std::getenv("MV_MILK_DATA"); dataDir && *dataDir)
        packDir = std::string(dataDir) + "/textures";
    const char* searchPaths[2] = {presetDir.c_str(), packDir.c_str()};
    projectm_set_texture_search_paths(player, searchPaths, packDir.empty() ? 1 : 2);

    projectm_load_preset_file(player, argv[1], false);
    if (presetFailed) return 5;
    const char* switchSetting = std::getenv("MV_MILK_SWITCH");
    const bool switching = switchSetting && std::string(switchSetting) == "1";
    if (switching && (std::fwrite("MLKR", 4, 1, frames) != 1 || std::fflush(frames))) return 7;

    short planar[2][512];
    short interleaved[1024];
    const size_t frameBytes = size_t(width) * height * 4;
    std::vector<unsigned char> pixels(frameBytes);
    unsigned char* shared = nullptr;
    if (const char* sharedPath = std::getenv("MV_MILK_SHM")) {
        const int fd = open(sharedPath, O_RDWR | O_CLOEXEC);
        struct stat info;
        if (fd < 0 || fstat(fd, &info) != 0 || size_t(info.st_size) < frameBytes) return 9;
        void* mapped = mmap(nullptr, frameBytes, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
        close(fd);
        if (mapped == MAP_FAILED) return 9;
        shared = static_cast<unsigned char*>(mapped);
    }
    while (std::fread(planar, sizeof(planar), 1, stdin) == 1) {
        if (switching && std::memcmp(planar, SWITCH_MARKER, sizeof(SWITCH_MARKER)) == 0) {
            const char* text = reinterpret_cast<const char*>(planar) + sizeof(SWITCH_MARKER);
            const std::string path(text, strnlen(text, sizeof(planar) - sizeof(SWITCH_MARKER)));
            const size_t cut = path.find_last_of('/');
            const std::string folder = cut == std::string::npos ? "." : path.substr(0, cut);
            int32_t status = 2;  // another folder: its own textures need a fresh helper
            if (folder == presetDir) {
                presetFailed = false;
                projectm_load_preset_file(player, path.c_str(), false);
                status = presetFailed ? 1 : 0;
                presetFailed = false;  // projectM keeps playing the previous preset
            }
            if (std::fwrite("MLKS", 4, 1, frames) != 1 || std::fwrite(&status, sizeof(status), 1, frames) != 1
                || std::fflush(frames)) return 7;
            if (status != 0) continue;
            projectm_opengl_render_frame(player);  // keep the last sound, as renderer.cpp does
        } else {
            for (int i = 0; i < 512; i++) {
                interleaved[2 * i] = planar[0][i];
                interleaved[2 * i + 1] = planar[1][i];
            }
            projectm_pcm_add_int16(player, interleaved, 512, PROJECTM_STEREO);
            projectm_opengl_render_frame(player);
        }
        if (presetFailed) return 5;
        // Opaque alpha, as renderer.cpp does: the sketch uploads bytes as they are.
        GLboolean scissor = glIsEnabled(GL_SCISSOR_TEST);
        glDisable(GL_SCISSOR_TEST);
        glColorMask(GL_FALSE, GL_FALSE, GL_FALSE, GL_TRUE);
        glClearColor(0, 0, 0, 1);
        glClear(GL_COLOR_BUFFER_BIT);
        glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        if (scissor) glEnable(GL_SCISSOR_TEST);
        // projectM 4 leaves its own framebuffer bound for reading (it only
        // resets the draw target), so without this we read its internal warp
        // buffer instead of the finished frame: composite shaders vanished.
        glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
        glReadPixels(0, 0, width, height, GL_BGRA, GL_UNSIGNED_BYTE, shared ? shared : pixels.data());
        if (glGetError() != GL_NO_ERROR) return 6;
        if (shared) {
            if (std::fwrite("MLK2", 4, 1, frames) != 1 || std::fflush(frames)) return 7;
        } else if (std::fwrite("MLK1", 4, 1, frames) != 1 ||
                   std::fwrite(pixels.data(), pixels.size(), 1, frames) != 1 || std::fflush(frames)) return 7;
    }
    projectm_destroy(player);
}
