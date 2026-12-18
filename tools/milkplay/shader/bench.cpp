#include "../cadence.hpp"
// Native GL, no window presentation. Orbit manually translates ../orbit.milk.
#define GL_GLEXT_PROTOTYPES
#include <SDL2/SDL.h>
#include <SDL2/SDL_opengl.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iostream>
#include <numeric>
#include <stdexcept>
#include <vector>

const char *orbit = R"(
uniform sampler2D previous;
uniform vec2 uResolution;
uniform float frame, uBass;
void main(){
    vec2 uv = gl_FragCoord.xy/uResolution;
    vec2 center = 0.5 + 0.2*vec2(cos(frame*0.09), -sin(frame*0.09));
    float radius = 0.12+0.1*min(3.0,uBass);
    vec2 p = (uv-center)*vec2(uResolution.x/uResolution.y,1.0);
    float sector = 6.2831853/5.0;
    float angle = atan(p.y,p.x+1e-7);
    float r = 2.0*length(p)*cos(mod(angle,sector)-sector*0.5)/(radius*cos(sector*0.5));
    vec3 old = texture2D(previous,uv).rgb*0.8;
    vec3 ink = vec3(0,1,mix(0.4,0.9,r));
    gl_FragColor = vec4(r<=1.0 ? ink : old,1);
}
)";
const char *composite = R"(
uniform sampler2D source;
uniform vec2 uResolution;
void main(){gl_FragColor=texture2D(source,gl_FragCoord.xy/uResolution);}
)";

GLuint program(const char *fragment) {
    GLuint p=glCreateProgram();
    for (auto type : {GL_VERTEX_SHADER, GL_FRAGMENT_SHADER}) {
        GLuint s=glCreateShader(type);
        const char *code=type==GL_VERTEX_SHADER ? "void main(){gl_Position=gl_Vertex;}" : fragment;
        glShaderSource(s,1,&code,nullptr);
        glCompileShader(s);
        GLint ok;
        glGetShaderiv(s,GL_COMPILE_STATUS,&ok);
        if (!ok) {
            char log[4096];
            glGetShaderInfoLog(s,sizeof log,nullptr,log);
            throw std::runtime_error(log);
        }
        glAttachShader(p,s);
        glDeleteShader(s);
    }
    glLinkProgram(p);
    GLint ok;
    glGetProgramiv(p,GL_LINK_STATUS,&ok);
    if (!ok) throw std::runtime_error("link failed");
    return p;
}

void bench(int w,int h,GLuint effect,GLuint copy,int mode) {
    GLuint tex[3],fbo[3];
    glGenTextures(3,tex);
    glGenFramebuffers(3,fbo);
    glViewport(0,0,w,h);
    for (int i=0;i<3;i++) {
        glBindTexture(GL_TEXTURE_2D,tex[i]);
        glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA8,w,h,0,GL_RGBA,GL_UNSIGNED_BYTE,nullptr);
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_LINEAR);
        glBindFramebuffer(GL_FRAMEBUFFER,fbo[i]);
        glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,tex[i],0);
        if (glCheckFramebufferStatus(GL_FRAMEBUFFER)!=GL_FRAMEBUFFER_COMPLETE)
            throw std::runtime_error("incomplete FBO");
        glClear(GL_COLOR_BUFFER_BIT);
    }
    for (auto p : {effect,copy}) {
        glUseProgram(p);
        glUniform2f(glGetUniformLocation(p,"uResolution"),w,h);
    }
    glUseProgram(effect);
    auto set=[&](const char *name,float v){glUniform1f(glGetUniformLocation(effect,name),v);};
    set("uMode",mode); set("uHue",0.53); set("uGlow",0.9); set("uTwist",1.3);
    set("uDensity",12); set("uMid",0.45); set("uHigh",0.6);
    auto draw=[&](GLuint p,int src,int dst){
        glUseProgram(p);
        glBindFramebuffer(GL_FRAMEBUFFER,fbo[dst]);
        glBindTexture(GL_TEXTURE_2D,tex[src]);
        glRectf(-1,-1,1,1);
    };
    std::vector<double> times;
    Cadence cadence;
    int count = Cadence::count();
    times.reserve(count);
    std::vector<unsigned char> first(w*h*4),last(first.size());
    // At fixed time a line accent should brighten pixels in place. A zoom
    // moves bright pixels off their old positions and fails this check.
    for (int test=0; test<(mode==0 ? 2 : mode==1 ? 1 : 0); ++test) {
        // Include the preview's 35 percent Silk blend in the Vault checks.
        set("uMode",test==1 ? 0.35f : float(mode));
        set("uTime",1.5f);
        set("uBass",0.4f);
        for (int pulse=0;pulse<=1;pulse++) {
            set("uPulse",pulse);
            draw(effect,1,0);
            glReadPixels(0,0,w,h,GL_RGBA,GL_UNSIGNED_BYTE,(pulse?last:first).data());
        }
        int brightened=0, dimmed=0;
        for(size_t i=0;i<first.size();i+=4) {
            int difference=0;
            for(int c=0;c<3;c++) difference+=int(last[i+c])-int(first[i+c]);
            brightened+=difference>12;
            dimmed+=difference< -3;
        }
        if(brightened<1000 || dimmed>0) throw std::runtime_error("pulse shifted the image or had no effect");
        set("uPulse",0);
        set("uMode",mode);
    }
    using Clock=std::chrono::steady_clock;
    for (int i=0;i<count+30;i++) {
        if(i>=30) cadence.begin();
        auto t=Clock::now();
        glUseProgram(effect);
        set("frame",i); set("uTime",float(i)/Cadence::hz()); set("uBass",0.5+0.5*sin(i*0.12));
        draw(effect,1-i%2,i%2);
        draw(copy,i%2,2);
        glFinish();
        if(i>=30) times.push_back(std::chrono::duration<double,std::milli>(Clock::now()-t).count());
        if(i>=30) cadence.finish();
        if(i==20 || i==count+29)
            glReadPixels(0,0,w,h,GL_RGBA,GL_UNSIGNED_BYTE,(i==20?first:last).data());
    }
    if(glGetError()!=GL_NO_ERROR) throw std::runtime_error("GL failure");
    int changed=0;
    for(size_t i=1;i<first.size();i+=4) changed+=abs(first[i]-last[i])>8;
    if(changed<1000) throw std::runtime_error("no motion");
    std::sort(times.begin(),times.end());
    std::cout<<(mode<0?"Orbit":mode==0?"Vault":"Silk")<<" "<<w<<"x"<<h
             <<" fps="<<1000.*count/std::accumulate(times.begin(),times.end(),0.)
             <<" p50/p95/p99/max ms "<<times[(count*50-1)/100]<<" "<<times[(count*95-1)/100]<<" "<<times[(count*99-1)/100]<<" "<<times.back()
             <<" late="<<(times.end()-std::upper_bound(times.begin(),times.end(),1000./Cadence::hz()))
             <<" changed="<<changed<<std::endl;
    cadence.report();
    glDeleteTextures(3,tex);
    glDeleteFramebuffers(3,fbo);
}

int main() {
    if(SDL_Init(SDL_INIT_VIDEO)) throw std::runtime_error(SDL_GetError());
    auto win=SDL_CreateWindow("bench",0,0,32,32,SDL_WINDOW_OPENGL|SDL_WINDOW_HIDDEN);
    auto ctx=SDL_GL_CreateContext(win);
    if(!ctx) throw std::runtime_error(SDL_GetError());
    std::cout<<glGetString(GL_RENDERER)<<" "<<glGetString(GL_VERSION)<<std::endl;
    std::ifstream file("../../../Music_Visualizer_CK/data/preset_lab.glsl");
    std::string source((std::istreambuf_iterator<char>(file)),{});
    GLuint lab=program(source.c_str()),shape=program(orbit),copy=program(composite);
    for(int h : {1440,2160}) {
        if(h==1440 && std::getenv("MV_BENCH_4K_ONLY")) continue;
        for(int mode : {-1,0,1}) bench(h*16/9,h,mode<0?shape:lab,copy,mode);
    }
    SDL_GL_DeleteContext(ctx);
    SDL_DestroyWindow(win);
    SDL_Quit();
}
