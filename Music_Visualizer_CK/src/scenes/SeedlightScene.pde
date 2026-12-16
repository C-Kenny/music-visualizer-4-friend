// Mathematics of Existence II. A sunflower model, then a deliberate
// distortion. At 135 degrees the ninth seed repeats the first bearing.
// Near the golden angle, links 21 and 34 indices apart wind opposite ways.
class SeedlightScene implements IScene {
  final int count = 720;
  final float[] sx = new float[count], sy = new float[count];
  final SceneParam[] knobs = {
    new SceneParam("period", "Cycle seconds", 20, 80, 32),
    new SceneParam("offset", "Angle offset (degrees)", -0.5, 0.5, 0),
    new SceneParam("twist", "Spiral distortion", 0, 2, 1)
  };
  double phase;
  float pulse, glint;
  public SceneParam[] getParams() { return knobs; }
  public boolean rendersEveryFrame() { return true; }
  public void onEnter() { phase = 0; pulse = glint = 0; }
  public void onExit() {}
  public void handleKey(char k) {}
  public void applyController(Controller c) {}
  public ControllerLayout[] getControllerLayout() { return null; }
  public String[] getCodeLines() { return new String[] {
    "Seedlight", "radius = spacing * sqrt(n)", "golden angle = 180 * (3 - sqrt(5))"
  }; }
  float ramp(float a, float b, float t) {
    float q = constrain((t-a)/(b-a),0,1);
    return q*q*(3-2*q);
  }
  public void drawScene(PGraphics pg) {
    phase = (phase + frameClock.frameSeconds/knobs[0].value) % 1.0;
    float t = (float)phase*32;
    pulse = lerp(pulse,constrain(analyzer.bass,0,1),ease(.14));
    glint = lerp(glint,constrain(analyzer.high,0,1),ease(.18));
    float unfold = ramp(2,10,t)*(1-ramp(28,32,t));
    float flower = ramp(8,13,t)*(1-ramp(25,30,t));
    float dream = ramp(17,22,t)*(1-ramp(24,29,t));
    float spin = TWO_PI*t/32;
    float stepAngle = lerp(135,180*(3-sqrt(5)),unfold)+knobs[1].value;
    float size = (1+.065*pulse)*(1+.37*dream);
    pg.pushMatrix();
    pg.pushStyle();
    pg.colorMode(RGB,255);
    pg.background(#030916);
    pg.translate(pg.width*.5,pg.height*.5);
    pg.scale(min(pg.height/720.0,pg.width/760.0));
    pg.ellipseMode(CENTER);
    pg.noStroke();
    for (int i=36;i>0;i--) {
      pg.fill(lerpColor(#0E7068,#7825CA,dream),5);
      pg.ellipse(0,0,i*25,i*25);
    }
    for (int i=1;i<=260;i++) {
      float a = i*2.39996 + spin;
      float r = 285+490*(.5+.5*sin(i*32.7+spin));
      float d = 1.2+1.1*sin(i+spin*4);
      pg.fill(#9EEBFF,90+80*glint);
      pg.ellipse(r*cos(a),r*sin(a),d,d);
    }
    if (flower>.001) {
      // Three overlapping whorls of tapered facets.
      for (int layer=2;layer>=0;layer--) {
        for (int i=0;i<34;i++) {
          float a = TWO_PI*(i+layer*.39)/34+spin+.11*sin(3*spin+layer)*dream;
          float length = (60+layer*39+18*sin(5*a-3*spin))*flower;
          float root = 196*size;
          float tip = root+length*size;
          float bend = a+.12*sin(3*a+spin)*dream;
          float mx = (root+tip)*.5*cos(bend), my = (root+tip)*.5*sin(bend);
          float w = 24*size*flower;
          for (int side=-1;side<=1;side+=2) {
            int gold = side<0 ? #F47B21 : #FFCE48;
            int violet = side<0 ? #7028CF : #FA4DB0;
            pg.fill(lerpColor(gold,violet,dream),flower*(224-layer*43));
            pg.triangle(root*cos(a),root*sin(a),mx+side*w*sin(a),my-side*w*cos(a),tip*cos(bend),tip*sin(bend));
          }
        }
      }
    }
    for (int i=0;i<count;i++) {
      float f = i/(float)count;
      float r = sqrt(f)*219*size;
      float a = spin+(i*stepAngle%360)*PI/180;
      float ripple = sin(6*a+f*9-spin*8);
      float distortion = dream*knobs[2].value;
      a += distortion*(1.4*f+.06*ripple);
      r *= 1+.095*distortion*ripple;
      sx[i] = r*cos(a);
      sy[i] = r*sin(a);
    }
    for (int stride=21;stride<=34;stride+=13) {
      float start = stride==21 ? 10 : 13;
      float strength = ramp(start,start+1,t)*(1-ramp(start+3,start+5,t));
      if (strength<=0) continue;
      pg.strokeWeight(1.5);
      for (int i=stride;i<count;i++) {
        pg.stroke(stride==21 ? #64FFF0 : #FFD675,strength*(110+90*cos(i*.018-spin*15)));
        pg.line(sx[i-stride],sy[i-stride],sx[i],sy[i]);
      }
    }
    pg.noStroke();
    for (int i=0;i<count;i++) {
      float f = i/(float)count;
      float light = .5+.5*cos(22*sqrt(f)-spin*12);
      float d = size*(4+6*unfold+3*light+2*glint);
      int amber = lerpColor(#FF9B39,#FFF6B7,light);
      int ocean = lerpColor(#11698B,#55FFE7,light);
      int ink = lerpColor(amber,ocean,ramp(.04,.85,f));
      ink = lerpColor(ink,lerpColor(#E835B7,#95FFFF,light),dream);
      pg.fill(ink,38);
      pg.ellipse(sx[i],sy[i],d*1.7,d*1.7);
      pg.fill(ink);
      pg.ellipse(sx[i],sy[i],d,d);
      pg.fill(#FFFBDD,180);
      pg.ellipse(sx[i]-d*.14,sy[i]-d*.19,d*.3,d*.3);
    }
    pg.popStyle();
    pg.popMatrix();
  }
}
