#include <algorithm>
#include <SDL2/SDL.h>
#include <GL/gl.h>
#include <libprojectM/projectM.hpp>
#include <cmath>
#include <iostream>
#include <vector>

int main(int argc, char** argv) {
    if (argc != 2) return 2;
    if (SDL_setenv("SDL_VIDEODRIVER","offscreen",1) || SDL_Init(SDL_INIT_VIDEO)) {
        std::cerr << SDL_GetError() << '\n';
        return 1;
    }
    constexpr int side = 320;
    auto window = SDL_CreateWindow("probe", 0, 0, side, side, SDL_WINDOW_OPENGL | SDL_WINDOW_HIDDEN);
    auto context = SDL_GL_CreateContext(window);
    if (!context) {
        std::cerr << SDL_GetError() << '\n';
        return 1;
    }
    std::cout << glGetString(GL_RENDERER) << " " << glGetString(GL_VERSION) << std::endl;
    projectM::Settings settings;
    settings.windowWidth = settings.windowHeight = side;
    settings.shuffleEnabled = false;
    settings.fps = 60;
    settings.datadir = ".";
    {
        projectM player(settings, projectM::FLAG_DISABLE_PLAYLIST_LOAD);
        player.projectM_resetGL(side, side);
        player.addPresetURL(argv[1], "probe", {3,3});
        player.addPresetURL("broken.milk", "invalid", {3,3});
        player.selectPreset(1, true);
        std::cout << "rejected=" << player.getErrorLoadingCurrentPreset() << std::endl;
        player.selectPreset(0, true);
        player.setPresetLock(true);
        unsigned selected = 0;
        if (!player.selectedPresetIndex(selected) || player.getPresetURL(selected) != argv[1]
            || player.getErrorLoadingCurrentPreset()) return 1;
        std::vector<unsigned char> pixels(side*side*3);
        int area[4] = {};
        int left = side, right = 0;
        for (int frame = 0; frame < 64; ++frame) {
            short pcm[2][512] = {};
            if ((frame / 16) % 2)
                for (int i = 0; i < 512; ++i)
                    pcm[0][i] = pcm[1][i] = short(22000 * std::sin(i * 6.283185307 / 256));
            player.pcm()->addPCM16(pcm);
            player.renderFrame();
            glReadPixels(0,0,side,side,GL_RGB,GL_UNSIGNED_BYTE,pixels.data());
            int green = 0, sumX = 0;
            for (size_t i = 0; i < pixels.size(); i+=3)
                if (pixels[i+1] > 180 && pixels[i] < 40) {
                    ++green;
                    sumX += (i/3) % side;
                }
            if (glGetError() != GL_NO_ERROR || !green) return 1;
            area[frame/16] += green;
            left = std::min(left, sumX/green);
            right = std::max(right, sumX/green);
        }
        std::cout << "Mean green pixels (quiet/pulse/quiet/pulse): ";
        for (int total : area) std::cout << total/16 << ' ';
        std::cout << "centroid range: " << right-left << std::endl;
        if (right-left < side/5 || area[1] < 2*area[0] || area[3] < 2*area[2])
            return 1;
    }
    SDL_GL_DeleteContext(context);
    SDL_DestroyWindow(window);
    SDL_Quit();
}
