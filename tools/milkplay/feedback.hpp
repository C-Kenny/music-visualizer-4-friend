#pragma once
// Include only in standalone Linux benchmarks, never in the live JVM.
static bool audit = false, feedbackOK = false;
static int targetW, targetH;

// 3.1.12 subtracts 16 pixels on each axis of these aligned feedback
// targets. Request padding, but keep the composite in the host FBO.
extern "C" void glViewport(GLint x, GLint y, GLsizei w, GLsizei h) {
    static auto viewport = reinterpret_cast<decltype(&glViewport)>(dlsym(RTLD_NEXT,"glViewport"));
    if (w==targetW+16 && h==targetH+16) {
        w=targetW;
        h=targetH;
    }
    viewport(x,y,w,h);
}

extern "C" void glCopyTexSubImage2D(GLenum target, GLint level, GLint dx, GLint dy,
                                   GLint x, GLint y, GLsizei w, GLsizei h) {
    static auto copy = reinterpret_cast<decltype(&glCopyTexSubImage2D)>(
        dlsym(RTLD_NEXT, "glCopyTexSubImage2D"));
    if (audit) {
        GLint tw, th, viewport[4];
        glGetTexLevelParameteriv(target, level, GL_TEXTURE_WIDTH, &tw);
        glGetTexLevelParameteriv(target, level, GL_TEXTURE_HEIGHT, &th);
        glGetIntegerv(GL_VIEWPORT, viewport);
        feedbackOK |= w==targetW && h==targetH && tw==w && th==h && viewport[2]==w && viewport[3]==h;
        printf("copy %dx%d into %dx%d viewport %dx%d\n", w,h,tw,th,viewport[2],viewport[3]);
    }
    copy(target,level,dx,dy,x,y,w,h);
}
