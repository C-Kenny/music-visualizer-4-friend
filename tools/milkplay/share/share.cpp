#include "../cadence.hpp"
// A single shared linear surface with strict producer/consumer ownership.
// Fork before GL setup. Each process imports the inherited dma-buf independently.
#define GL_GLEXT_PROTOTYPES
#include <GL/gl.h>
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <gbm.h>
#include <libprojectM/projectM.hpp>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include <fcntl.h>
#include <cassert>
#include <cmath>
#include <chrono>
#include <algorithm>
#include <numeric>
#include <vector>
#include <iostream>
#include <dlfcn.h>
#include <cstdlib>

constexpr int warm = 30;
int countFrames = 240;
int w, h;
// Benchmark-only workaround matching the direct projectM benchmark.
// projectM 3 subtracts 16 from aligned feedback dimensions. Request 16
// extra pixels and clamp the final pass to the actual shared surface.
extern "C" void glViewport(GLint x,GLint y,GLsizei width,GLsizei height) {
    static auto viewport=reinterpret_cast<decltype(&glViewport)>(dlsym(RTLD_NEXT,"glViewport"));
    if(width==w+16 && height==h+16) viewport(x,y,w,h);
    else viewport(x,y,width,height);
}
using Clock = std::chrono::steady_clock;

int allocate(int &stride) {
    int node = open("/dev/dri/renderD128", O_RDWR);
    assert(node >= 0);
    auto device = gbm_create_device(node);
    assert(device);
    auto bo = gbm_bo_create(device,w,h,GBM_FORMAT_ARGB8888,GBM_BO_USE_LINEAR|GBM_BO_USE_RENDERING);
    assert(bo && gbm_bo_get_plane_count(bo)==1 && gbm_bo_get_offset(bo,0)==0);
    int fd = gbm_bo_get_fd(bo);
    assert(fd>=0);
    stride = gbm_bo_get_stride(bo);
    gbm_bo_destroy(bo);
    gbm_device_destroy(device);
    close(node);
    return fd;
}

GLuint setup(int fd, int stride) {
    auto display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    assert(eglInitialize(display,nullptr,nullptr) && eglBindAPI(EGL_OPENGL_API));
    EGLint cfg[]={EGL_SURFACE_TYPE,EGL_PBUFFER_BIT,EGL_RENDERABLE_TYPE,EGL_OPENGL_BIT,
                  EGL_RED_SIZE,8,EGL_GREEN_SIZE,8,EGL_BLUE_SIZE,8,EGL_ALPHA_SIZE,8,EGL_NONE};
    EGLConfig config;
    EGLint n;
    assert(eglChooseConfig(display,cfg,&config,1,&n) && n);
    EGLint dims[]={EGL_WIDTH,w,EGL_HEIGHT,h,EGL_NONE};
    auto surface=eglCreatePbufferSurface(display,config,dims);
    auto ctx=eglCreateContext(display,config,EGL_NO_CONTEXT,nullptr);
    assert(surface && ctx && eglMakeCurrent(display,surface,surface,ctx));
    EGLAttrib attrs[]={EGL_WIDTH,w,EGL_HEIGHT,h,EGL_LINUX_DRM_FOURCC_EXT,GBM_FORMAT_ARGB8888,
        EGL_DMA_BUF_PLANE0_FD_EXT,fd,EGL_DMA_BUF_PLANE0_OFFSET_EXT,0,EGL_DMA_BUF_PLANE0_PITCH_EXT,stride,
        EGL_DMA_BUF_PLANE0_MODIFIER_LO_EXT,0,EGL_DMA_BUF_PLANE0_MODIFIER_HI_EXT,0,EGL_NONE};
    auto img=eglCreateImage(display,EGL_NO_CONTEXT,EGL_LINUX_DMA_BUF_EXT,nullptr,attrs);
    assert(img);
    close(fd);
    GLuint texture,fbo;
    glGenTextures(1,&texture);
    glBindTexture(GL_TEXTURE_2D,texture);
    auto attach = reinterpret_cast<void(*)(GLenum,void*)>(eglGetProcAddress("glEGLImageTargetTexture2DOES"));
    assert(attach);
    attach(GL_TEXTURE_2D,img);
    eglDestroyImage(display,img);
    glGenFramebuffers(1,&fbo);
    glBindFramebuffer(GL_FRAMEBUFFER,fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,texture,0);
    assert(glCheckFramebufferStatus(GL_FRAMEBUFFER)==GL_FRAMEBUFFER_COMPLETE);
    glBindFramebuffer(GL_FRAMEBUFFER,0);
    glBindTexture(GL_TEXTURE_2D,0);
    return fbo;
}

void transfer(GLuint src,GLuint dst) {
    glBindFramebuffer(GL_READ_FRAMEBUFFER,src);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER,dst);
    glBlitFramebuffer(0,0,w,h,0,0,w,h,GL_COLOR_BUFFER_BIT,GL_NEAREST);
    glBindFramebuffer(GL_FRAMEBUFFER,0);
    glFinish();
    assert(glGetError()==GL_NO_ERROR);
}

void produce(int sock,GLuint fbo,const char *preset) {
    projectM::Settings s;
    s.textureSize=w; s.windowWidth=w; s.windowHeight=h; s.fps=144; s.shuffleEnabled=false;
    s.datadir=".";
    projectM player(s,projectM::FLAG_DISABLE_PLAYLIST_LOAD);
    player.projectM_resetGL(w+16,h+16);
    player.addPresetURL(preset,"test",{3,3});
    player.selectPreset(0,true);
    player.setPresetLock(true);
    unsigned id=0;
    assert(player.selectedPresetIndex(id) && player.getPresetURL(id)==preset && !player.getErrorLoadingCurrentPreset());
    short pcm[2][512];
    for(int i=0;i<warm+countFrames;i++){
        assert(recv(sock,pcm,sizeof pcm,0)==sizeof pcm);
        glBindFramebuffer(GL_FRAMEBUFFER,fbo);
        player.pcm()->addPCM16(pcm);
        player.renderFrame();
        if(i==29){ GLint v[4]; glGetIntegerv(GL_VIEWPORT,v); assert(v[2]==w && v[3]==h); }
        glFinish();
        assert(glGetError()==GL_NO_ERROR);
        assert(write(sock,"X",1)==1);
    }
}

void consume(int sock,GLuint fbo) {
    Cadence cadence;
    std::vector<double> times;
    times.reserve(countFrames);
    std::vector<unsigned char> pixels(w*h*4);
    short pcm[2][512];
    int changes=0,lit=0;
    unsigned last=0;
    for(int i=0;i<warm+countFrames;i++){
        for(int j=0;j<512;j++) pcm[0][j]=pcm[1][j]=short(20000*sin(j*6.2831853/128)*((i/15)%2));
        if(i>=warm) cadence.begin();
        auto start=Clock::now();
        assert(write(sock,pcm,sizeof pcm)==sizeof pcm);
        char reply;
        assert(read(sock,&reply,1)==1);
        transfer(fbo,0);
        if(i>=warm) times.push_back(std::chrono::duration<double,std::milli>(Clock::now()-start).count());
        if(i>=warm) cadence.finish();
        else if(i>=18 && i<28){ // Only read back for validation, before the timed loop.
            glReadPixels(0,0,w,h,GL_RGBA,GL_UNSIGNED_BYTE,pixels.data());
            unsigned hash=0,bright=0;
            for(size_t k=0;k<pixels.size();k+=124){
                unsigned sum=pixels[k]+pixels[k+1]+pixels[k+2];
                hash=hash*31+sum; bright+=sum>16;
            }
            lit+=bright>50;
            changes+=(i>18 && hash!=last); last=hash;
        }
    }
    cadence.report();
    assert(lit && changes);
    std::sort(times.begin(),times.end());
    auto percentile=[&](double p){return times[std::ceil(p*countFrames)-1];};
    std::cout<<"frames="<<countFrames<<" "<<glGetString(GL_RENDERER)<<" "<<w<<"x"<<h<<" lit="<<lit<<" changes="<<changes
      <<" fps="<<1000*times.size()/std::accumulate(times.begin(),times.end(),0.0)
      <<" p50="<<percentile(.50)<<" p95="<<percentile(.95)<<" p99="<<percentile(.99)<<" max="<<times.back()
      <<" late="<<(times.end()-std::upper_bound(times.begin(),times.end(),1000.0/144))<<std::endl;
}

int main(int argc,char**argv){
    assert(argc==3);
    countFrames=Cadence::count();
    assert(countFrames>0 && countFrames<=100000);
    w=atoi(argv[1]); assert(w==2560 || w==3840); h=w*9/16;
    int sockets[2],stride;
    assert(socketpair(AF_UNIX,SOCK_SEQPACKET,0,sockets)==0);
    int fd=allocate(stride);
    pid_t child=fork();
    assert(child>=0);
    if(!child){
        close(sockets[0]);
        produce(sockets[1],setup(fd,stride),argv[2]);
        _exit(0);
    }
    close(sockets[1]);
    consume(sockets[0],setup(fd,stride));
    int status;
    assert(waitpid(child,&status,0)==child && status==0);
}
