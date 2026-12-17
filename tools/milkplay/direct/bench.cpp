#include "../cadence.hpp"
// Linux projectM 3.1.12 direct rendering benchmark. Audit actual feedback copies.
#define GL_GLEXT_PROTOTYPES
#include <GL/gl.h>
#include <SDL2/SDL.h>
#include <libprojectM/projectM.hpp>
#include <dlfcn.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <numeric>
#include <vector>

#include "../feedback.hpp"

int main(int argc, char** argv) {
    if (argc!=3) return 2;
    int w=atoi(argv[2]), h=w*9/16;
    if (w!=2560 && w!=3840) return 2;
    targetW=w;
    targetH=h;
    int count=Cadence::count();
    if (count<100 || count>100000) return 2;
    if (SDL_setenv("SDL_VIDEODRIVER","offscreen",1) || SDL_Init(SDL_INIT_VIDEO)) return 3;
    auto window=SDL_CreateWindow("direct",0,0,w,h,SDL_WINDOW_OPENGL|SDL_WINDOW_HIDDEN);
    if (!window || !SDL_GL_CreateContext(window)) return 4;
    printf("%dx%d %s\n",w,h,glGetString(GL_RENDERER));
    projectM::Settings s;
    s.windowWidth=w+16;
    s.windowHeight=h+16;
    s.textureSize=w;
    s.fps=Cadence::hz();
    s.shuffleEnabled=false;
    s.datadir=".";
    projectM player(s,projectM::FLAG_DISABLE_PLAYLIST_LOAD);
    player.projectM_resetGL(w+16,h+16);
    player.addPresetURL(argv[1],"local",{3,3});
    player.selectPreset(0,true);
    player.setPresetLock(true);
    unsigned selected=0;
    if (!player.selectedPresetIndex(selected) || player.getPresetURL(selected)!=argv[1]
        || player.getErrorLoadingCurrentPreset()) return 5;

    GLuint tex,fbo;
    glGenTextures(1,&tex);
    glBindTexture(GL_TEXTURE_2D,tex);
    glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA8,w,h,0,GL_RGBA,GL_UNSIGNED_BYTE,nullptr);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_LINEAR);
    glGenFramebuffers(1,&fbo);
    glBindFramebuffer(GL_FRAMEBUFFER,fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,tex,0);
    if (glCheckFramebufferStatus(GL_FRAMEBUFFER)!=GL_FRAMEBUFFER_COMPLETE) return 6;
    short pcm[2][512]={};
    std::vector<double> ms;
    using Clock=std::chrono::steady_clock;
    auto frame=[&](int n) {
        for (int i=0;i<512;i++) pcm[0][i]=pcm[1][i]=short((n%30<15?0:20000)*sin(i*6.283185307/128));
        auto t=Clock::now();
        glBindFramebuffer(GL_FRAMEBUFFER,fbo);
        player.pcm()->addPCM16(pcm);
        player.renderFrame();
        if (audit) {
            GLint v[4], bound;
            glGetIntegerv(GL_VIEWPORT,v);
            glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING,&bound);
            printf("final viewport %dx%d\n",v[2],v[3]);
            if (!feedbackOK || v[0] || v[1] || v[2]!=w || v[3]!=h || GLuint(bound)!=fbo) exit(8);
        }
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER,0);
        glBlitFramebuffer(0,0,w,h,0,0,w,h,GL_COLOR_BUFFER_BIT,GL_NEAREST);
        glFinish();
        double elapsed=std::chrono::duration<double,std::milli>(Clock::now()-t).count();
        if (auto err=glGetError()) {printf("GL error %x\n",err);exit(7);}
        return elapsed;
    };
    for (int n=0;n<30;n++) {
        audit=n==29;
        frame(n);
    }
    audit=false;
    Cadence cadence;
    ms.reserve(count);
    for (int n=0;n<count;n++) {
        cadence.begin();
        ms.push_back(frame(n));
        cadence.finish();
    }
    cadence.report();
    std::sort(ms.begin(),ms.end());
    int misses=std::count_if(ms.begin(),ms.end(),[](double t){return t>1000./Cadence::hz();});
    printf("fps %.2f p50 %.3f p95 %.3f p99 %.3f max %.3f missed %d/%d\n",
           1000.*count/std::accumulate(ms.begin(),ms.end(),0.),ms[(count*50-1)/100],
           ms[(count*95-1)/100],ms[(count*99-1)/100],ms.back(),misses,count);
    std::vector<unsigned char> a(w*h*4), b(a.size());
    glBindFramebuffer(GL_READ_FRAMEBUFFER,0);
    glReadPixels(0,0,w,h,GL_RGBA,GL_UNSIGNED_BYTE,a.data());
    for(int n=0;n<12;n++) frame(n);
    glBindFramebuffer(GL_READ_FRAMEBUFFER,0);
    glReadPixels(0,0,w,h,GL_RGBA,GL_UNSIGNED_BYTE,b.data());
    int lit=0,changed=0;
    for(size_t i=0;i<a.size();i++) if(i%4!=3) {
        lit+=a[i]>16;
        changed+=abs(a[i]-b[i])>4;
    }
    printf("lit channels %d changed %d\n",lit,changed);
    return glGetError() || lit<100 || changed<100;
}
