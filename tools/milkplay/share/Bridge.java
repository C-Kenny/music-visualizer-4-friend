// Offscreen compatibility probe. Never load this test library into the sketch.
import com.jogamp.opengl.*;
import java.nio.*;

public class Bridge {
    static native boolean attach(int fd, int pitch, int width, int height);
    static native boolean finished(int producer);
    static native boolean request(int socket, byte[] stereo);

    public static void main(String[] args) {
        System.loadLibrary("bridge");
        int width = Integer.parseInt(args[3]), height = width*9/16;
        GLProfile profile = GLProfile.get(GLProfile.GLES3);
        GLCapabilities caps = new GLCapabilities(profile);
        caps.setDoubleBuffered(false);
        GLOffscreenAutoDrawable surface = GLDrawableFactory.getFactory(profile)
            .createOffscreenAutoDrawable(null, caps, null, 320, 180);
        try {
            surface.display();
            boolean ran = surface.invoke(true, drawable -> {
                GL2ES3 gl = drawable.getGL().getGL2ES3();
                System.out.println(gl.glGetString(GL.GL_RENDERER));
                int[] id = new int[1];
                gl.glGenTextures(1,id,0);
                gl.glBindTexture(GL.GL_TEXTURE_2D,id[0]);
                if (!gl.isExtensionAvailable("GL_OES_EGL_image") || !attach(Integer.parseInt(args[0]),Integer.parseInt(args[1]),width,height))
                    throw new IllegalStateException("dma-buf import unavailable");
                int texture = id[0]; gl.glGenFramebuffers(1,id,0);
                gl.glBindFramebuffer(GL.GL_READ_FRAMEBUFFER,id[0]);
                gl.glFramebufferTexture2D(GL.GL_READ_FRAMEBUFFER,GL.GL_COLOR_ATTACHMENT0,
                    GL.GL_TEXTURE_2D,texture,0);
                if (gl.glCheckFramebufferStatus(GL.GL_READ_FRAMEBUFFER)!=GL.GL_FRAMEBUFFER_COMPLETE)
                    throw new IllegalStateException("incomplete shared framebuffer");
                int socket = Integer.parseInt(args[2]), count = Integer.parseInt(args[4]);
                byte[] quiet = new byte[2048], bass = new byte[2048];
                ShortBuffer samples = ByteBuffer.wrap(bass).order(ByteOrder.nativeOrder()).asShortBuffer();
                for (int j=0;j<1024;j++) samples.put((short)(20000*Math.sin(j*Math.PI/64)));
                ByteBuffer pixels = ByteBuffer.allocateDirect(320*180*4);
                int last=0, changed=0, lit=0;
                for (int i=0;i<count;i++) {
                    if (!request(socket,i/15%2==0 ? quiet : bass))
                        throw new IllegalStateException("producer disconnected");
                    gl.glBlitFramebuffer(0,0,width,height,0,0,320,180,GL.GL_COLOR_BUFFER_BIT,GL.GL_LINEAR);
                    gl.glFinish();
                    if (i%10==0) {
                        gl.glBindFramebuffer(GL.GL_READ_FRAMEBUFFER,drawable.getContext().getDefaultDrawFramebuffer());
                        gl.glReadPixels(0,0,320,180,GL.GL_RGBA,GL.GL_UNSIGNED_BYTE,pixels);
                        int hash=0, bright=0;
                        for(int k=0;k<pixels.capacity();k+=4) {
                            int v=(pixels.get(k)&255)+(pixels.get(k+1)&255)+(pixels.get(k+2)&255);
                            hash=31*hash+v;
                            if(v>16) bright++;
                        }
                        if(bright>20) lit++;
                        if(i>0 && hash!=last) changed++;
                        last=hash;
                        gl.glBindFramebuffer(GL.GL_READ_FRAMEBUFFER,id[0]);
                    }
                    if(gl.glGetError()!=GL.GL_NO_ERROR) throw new IllegalStateException("GL failure");
                }
                if (!finished(Integer.parseInt(args[5]))) throw new IllegalStateException("producer failed");
                if(lit<5 || changed<5) throw new IllegalStateException("blank or frozen output");
                System.out.println("JOGL PASS width="+width+" lit="+lit+" changes="+changed);
                return true;
            });
            if (!ran) throw new IllegalStateException("consumer did not run");
        } finally {
            surface.destroy();
        }
    }
}
