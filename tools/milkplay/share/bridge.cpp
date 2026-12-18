// Disposable JOGL test only. No projectM code or GL interposition in Java.
#include <jni.h>
#include <GL/gl.h>
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <gbm.h>
#include <unistd.h>
#include <sys/socket.h>
#include "image.hpp"

extern "C" JNIEXPORT jboolean JNICALL Java_Bridge_attach(JNIEnv*,jclass,jint fd,jint stride,jint w,jint h) {
    auto display=eglGetCurrentDisplay();
    return display!=EGL_NO_DISPLAY && eglGetCurrentContext()!=EGL_NO_CONTEXT && importImage(display,fd,stride,w,h);
}

extern "C" JNIEXPORT jboolean JNICALL Java_Bridge_request(JNIEnv* env,jclass,jint sock,jbyteArray samples) {
    jbyte pcm[2048];
    if(env->GetArrayLength(samples)!=sizeof pcm) return false;
    env->GetByteArrayRegion(samples,0,sizeof pcm,pcm);
    char ack;
    return send(sock,pcm,sizeof pcm,MSG_NOSIGNAL)==sizeof pcm &&
           read(sock,&ack,1)==1 && ack=='X';
}

#include <sys/wait.h>
extern "C" JNIEXPORT jboolean JNICALL Java_Bridge_finished(JNIEnv*,jclass,jint producer) {
    int status;
    return producer>0 && waitpid(producer,&status,0)==producer && status==0;
}
