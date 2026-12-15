// The stereo waveform remains at full resolution over the adaptive stage.
class AstraHalo {
  final int samples = 192;
  final float[][] trace = new float[2][samples+1];

  void draw(PGraphics pg, float cx, float cy, float radius, float phase,
            float hue, float wings) {
    if (wings<=.001 || audio==null) return;
    pg.pushStyle();
    pg.pushMatrix();
    pg.translate(cx,cy);
    pg.colorMode(HSB, TWO_PI,1,1,1);
    pg.noStroke();
    pg.blendMode(ADD);
    float warm = (hue+.39)%TWO_PI;
    if (warm < 0) warm += TWO_PI;
    float ice = (warm+3.02)%TWO_PI;
    pg.beginShape(QUADS);
    wing(pg,0,audio.left(),radius,max(1.8*radius,cx),phase,ice,warm,wings);
    wing(pg,1,audio.right(),radius,max(1.8*radius,pg.width-cx),phase,ice,warm,wings);
    pg.endShape();
    pg.blendMode(BLEND);
    pg.popMatrix();
    pg.popStyle();
  }

  // One channel on each side. Sample once, draw a translucent tail and
  // hot core from the same trace so live buffer updates never split them.
  void wing(PGraphics pg,int side,AudioBuffer source,float radius,float reach,
            float phase,float ice,float warm,float opacity) {
    if (source==null || source.size()==0) return;
    float gain = audio.isDeviceInput() ? audio.deviceInputGain : 1;
    float dir = side==0 ? -1 : 1;
    float prevX = 0, prevY = 0, prevAlpha = 0;
    float[] channel = trace[side];
    for (int i=0;i<=samples;i++) {
      float u = i/(float)samples;
      float raw = constrain(source.get(int(u*(source.size()-1)))*gain,-1,1);
      channel[i] = lerp(channel[i],raw,ease(.39));   // .39 per 60 Hz frame, at any frame rate
      float x = dir*lerp(radius*.87,reach,u);
      float envelope = sin(PI*u);
      float alpha = envelope*opacity;
      float y = radius*envelope*(.065*sin(9*u-1.8*phase)+.57*channel[i]);
      if (i>0) {
        for (int pass=0;pass<3;pass++) {
          float widthPx = max(.7, radius*(pass==0 ? .029 : pass==1 ? .009 : .0025));
          float power = pass==0 ? .08 : pass==1 ? .31 : .87;
          float tint = pass==0 ? warm : ice;
          pg.fill(tint,pass==2 ? .15 : .77,1,power*prevAlpha);
          pg.vertex(prevX,prevY-widthPx);
          pg.vertex(prevX,prevY+widthPx);
          pg.fill(tint,pass==2 ? .15 : .77,1,power*alpha);
          pg.vertex(x,y+widthPx);
          pg.vertex(x,y-widthPx);
        }
      }
      prevX=x; prevY=y; prevAlpha=alpha;
    }
  }
}
