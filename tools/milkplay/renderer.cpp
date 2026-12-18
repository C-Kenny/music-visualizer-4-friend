#include <cstdlib>
#include <string>
// One trusted preset per process. Each 512-sample planar stereo block requests one
// bottom-up BGRA frame. Keep library diagnostics away from the binary pipe.
#include <SDL2/SDL.h>
#include <GL/gl.h>
#include <libprojectM/projectM.hpp>
#include <cstring>
#include <cstdint>
#include <cstdio>
#include <unistd.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/prctl.h>
#include <signal.h>
#include <sys/resource.h>
#include <vector>

// MV_MILK_SWITCH=1: one helper serves many presets. It answers "MLKR" once
// it is ready, and a request block that starts with SWITCH_MARKER carries a
// preset path (UTF-8, NUL-padded) instead of sound. The reply is "MLKS" and
// a native int32: 0 loaded (a frame follows), 1 failed to load, 2 needs a
// fresh helper (another folder: projectM 3 reads sibling textures at start).
// Restarting cost about 0.35 s per preset; a switch costs one preset load.
static const char SWITCH_MARKER[16] = {'M','V','-','M','I','L','K','-','S','W','I','T','C','H','-','1'};

static bool loadOnly(projectM& player, const std::string& path) {
    player.clearPlaylist();
    player.addPresetURL(path, "local", {3, 3});
    player.selectPreset(0, true);
    player.setPresetLock(true);
    unsigned selected = 0;
    return player.selectedPresetIndex(selected) && player.getPresetURL(selected) == path
        && !player.getErrorLoadingCurrentPreset();
}

int main(int argc, char** argv) {
    // A dead host cannot recover a renderer stuck in the GL driver.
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
    // Bigger pipe, fewer wakeups per frame (8 MB at 1080p). Best effort: the
    // kernel caps it at /proc/sys/fs/pipe-max-size, 1 MB by default.
    fcntl(frameFd, F_SETPIPE_SZ, 1 << 20);
    FILE* frames = fdopen(frameFd, "wb");
    if (!frames || dup2(STDERR_FILENO, STDOUT_FILENO) < 0 || argc != 3 ||
        std::string(argv[2]) != "--stereo") return 2;
    if (SDL_setenv("SDL_VIDEODRIVER", "offscreen", 1) || SDL_Init(SDL_INIT_VIDEO)) return 3;
    auto window = SDL_CreateWindow("milkplay", 0, 0, width, height,
                                   SDL_WINDOW_OPENGL | SDL_WINDOW_HIDDEN);
    if (!window || !SDL_GL_CreateContext(window)) return 4;
    projectM::Settings settings;
    settings.windowWidth = width;
    settings.windowHeight = height;
    settings.fps = 60;
    settings.shuffleEnabled = false;
    // projectM looks for textures in <datadir>/textures. MV_MILK_DATA points at
    // the fetched texture pack (scripts/milkdrop/fetch-presets.sh).
    const char* dataDir = std::getenv("MV_MILK_DATA");
    settings.datadir = dataDir && *dataDir ? dataDir : ".";
    // projectM 3.1.12 also scans presetURL for images, so textures that a
    // pack keeps beside its presets load from where they are. The playlist
    // itself stays disabled (FLAG_DISABLE_PLAYLIST_LOAD).
    const std::string presetPath = argv[1];
    const size_t slash = presetPath.find_last_of('/');
    settings.presetURL = slash == std::string::npos ? "." : presetPath.substr(0, slash);
    projectM player(settings, projectM::FLAG_DISABLE_PLAYLIST_LOAD);
    player.projectM_resetGL(width, height);
    if (!loadOnly(player, argv[1])) return 5;
    const char* switchSetting = std::getenv("MV_MILK_SWITCH");
    const bool switching = switchSetting && std::string(switchSetting) == "1";
    if (switching && (fwrite("MLKR", 4, 1, frames) != 1 || fflush(frames))) return 7;

    short pcm[2][512];
    short sound[2][512] = {};  // last real sound: a switch block is not audio
    const size_t frameBytes = size_t(width) * height * 4;
    std::vector<unsigned char> pixels(frameBytes);
    // MV_MILK_SHM names a file the sketch created and mapped. Pixels go
    // there and the pipe only carries "MLK2": pushing 8 MB a frame through
    // the pipe cost 12 ms at 1080p, more than rendering and readback together.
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
    while (fread(pcm, sizeof(pcm), 1, stdin) == 1) {
        if (switching && std::memcmp(pcm, SWITCH_MARKER, sizeof(SWITCH_MARKER)) == 0) {
            const char* text = reinterpret_cast<const char*>(pcm) + sizeof(SWITCH_MARKER);
            const std::string path(text, strnlen(text, sizeof(pcm) - sizeof(SWITCH_MARKER)));
            const size_t cut = path.find_last_of('/');
            const std::string folder = cut == std::string::npos ? "." : path.substr(0, cut);
            const int32_t status = folder != settings.presetURL ? 2 : loadOnly(player, path) ? 0 : 1;
            if (fwrite("MLKS", 4, 1, frames) != 1 || fwrite(&status, sizeof(status), 1, frames) != 1
                || fflush(frames)) return 7;
            if (status != 0) continue;
        } else {
            std::memcpy(sound, pcm, sizeof(pcm));
        }
        player.pcm()->addPCM16(sound);
        player.renderFrame();
        // The sketch uploads these bytes as they are, alpha included, so make
        // every pixel opaque on the GPU first. State is restored for projectM.
        GLboolean scissor = glIsEnabled(GL_SCISSOR_TEST);
        glDisable(GL_SCISSOR_TEST);
        glColorMask(GL_FALSE, GL_FALSE, GL_FALSE, GL_TRUE);
        glClearColor(0, 0, 0, 1);
        glClear(GL_COLOR_BUFFER_BIT);
        glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        if (scissor) glEnable(GL_SCISSOR_TEST);
        glReadPixels(0, 0, width, height, GL_BGRA, GL_UNSIGNED_BYTE, shared ? shared : pixels.data());
        if (glGetError() != GL_NO_ERROR) return 6;
        if (shared) {
            if (fwrite("MLK2", 4, 1, frames) != 1 || fflush(frames)) return 7;
        } else if (fwrite("MLK1", 4, 1, frames) != 1 ||
                   fwrite(pixels.data(), pixels.size(), 1, frames) != 1 || fflush(frames)) return 7;
    }
}
