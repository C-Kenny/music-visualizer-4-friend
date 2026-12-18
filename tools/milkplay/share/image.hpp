#pragma once
// Bind a single linear ARGB8888 dma-buf to the caller's current texture.
static bool importImage(EGLDisplay display,int fd,int stride,int w,int h) {
    EGLAttrib attrs[]={EGL_WIDTH,w,EGL_HEIGHT,h,EGL_LINUX_DRM_FOURCC_EXT,GBM_FORMAT_ARGB8888,
        EGL_DMA_BUF_PLANE0_FD_EXT,fd,EGL_DMA_BUF_PLANE0_OFFSET_EXT,0,EGL_DMA_BUF_PLANE0_PITCH_EXT,stride,
        EGL_DMA_BUF_PLANE0_MODIFIER_LO_EXT,0,EGL_DMA_BUF_PLANE0_MODIFIER_HI_EXT,0,EGL_NONE};
    auto img=eglCreateImage(display,EGL_NO_CONTEXT,EGL_LINUX_DMA_BUF_EXT,nullptr,attrs);

    close(fd);
    if(!img) return false;
    auto attach = reinterpret_cast<void(*)(GLenum,void*)>(eglGetProcAddress("glEGLImageTargetTexture2DOES"));
    if(attach) attach(GL_TEXTURE_2D,img);
    eglDestroyImage(display,img);
    return attach && glGetError()==GL_NO_ERROR;
}
