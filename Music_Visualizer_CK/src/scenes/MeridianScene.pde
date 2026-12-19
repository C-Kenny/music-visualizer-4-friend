// Blender meshes in data/meridian. Sand is a unit cylinder deformed in metal.vert.
class MeridianScene implements IScene {
  PShape crown, studs, posts, glass, sand;
  PShader mat;
  PShader starfield;
  int sky, previousMs;
  float since, turn, fill, orbit, baseline;
  float low, mid, treble, kick, phase, pitch, pulseAge=5, roll, rollStart;
  float[] bins=new float[42];
  SceneParam strength=new SceneParam("response","Response",.25,1.6,1);
  SceneParam warmth = new SceneParam("warmth","Silver to gold",0,1,0);
  SceneParam zoom = new SceneParam("zoom","Scale",.6,1.12,1);
  SceneParam[] params = {warmth,zoom,strength};
  SceneParam[] getParams(){return params;}
  // owner null: the draw thread's renderer. Otherwise the background
  // renderer, and tessellated right away (BackgroundShapes.pde).
  PShape mesh(PGraphics owner,String name){
    PShape m=owner==null?loadShape("meridian/"+name+".obj"):owner.loadShape("meridian/"+name+".obj");
    m.disableStyle();
    if(owner!=null)tessellateNow(m);
    return m;
  }
  synchronized void loadMeshes(PGraphics owner){
    if(crown!=null)return;
    PShape c=mesh(owner,"Crown");
    studs=mesh(owner,"Studs"); posts=mesh(owner,"Pillars");
    glass=mesh(owner,"Crystal"); sand=mesh(owner,"Sand");
    crown=c;   // last: crown!=null means all five are there
  }
  // Startup screen, background thread: reading and cutting the five models
  // was most of this scene's warm-up.
  void prepareOffThread(){ if(backgroundShapeOwner!=null)loadMeshes(backgroundShapeOwner); }
  // Advance by one display delta per refresh, consuming each logic event once.
  boolean rendersEveryFrame(){return true;}
  boolean needsWarmUp(){return true;}
  void warmUp(PGraphics pg){
    onEnter();
    pg.beginDraw();
    try { render(pg); }
    finally { pg.endDraw(); }
  }
  void onEnter(){
    loadMeshes(null);
    if(mat==null){
      starfield=loadShader("meridian/starfield.glsl");
      mat=loadShader("meridian/metal.frag","meridian/metal.vert");
    }
    roll=rollStart=0; pulseAge=5; previousMs=-1; turn=-1; since=fill=baseline=0;
  }
  void onExit(){}
  void drop(){
    if(fill>=1){
      println("[Meridian] flip at "+previousMs+" ms");
      turn=0; fill=0; pulseAge=0;
      rollStart=roll;
    }
  }
  void drawScene(PGraphics pg){
    float dt=frameClock.frameSeconds;
    int pos=frameClock.isFixed() || audio.player==null ? -1 : audio.player.position();
    boolean jump=pos<previousMs || pos-previousMs>750;
    if(pos>=0) dt=previousMs<0||jump ? 0 : (pos-previousMs)*.001;
    if(jump){fill=0; turn=-1;}
    int before=previousMs;
    previousMs=pos;
    since+=dt;
    pulseAge+=dt;
    float attack=1-exp(-dt*14);
    low=lerp(low,max(analyzer.bass,analyzer.bassLine.level),attack);
    mid=lerp(mid,max(analyzer.mid,analyzer.vocals.level),attack);
    treble=lerp(treble,max(analyzer.high,analyzer.hats.level),attack);
    kick*=exp(-dt*6);
    if(newTick() && (analyzer.kick.hit || analyzer.isBeat)){
      kick=1;
      if(pulseAge>.38) pulseAge=0;
    }
    phase+=dt*(.08+.48*mid);
    for(int i=0;i<bins.length;i++){
      float v=constrain(analyzer.spectrum[i],0,1);
      bins[i]=lerp(bins[i],v,1-exp(-dt*(v>bins[i]?24:5)));
    }
    if(turn>=0) turn+=dt;
    if(turn<0 || turn>=1){
      float bass=constrain(analyzer.bass,0,1);
      fill=min(1, fill+dt*(.085+.12*bass));
      if(pos>=0 && dropPredictor.isReady && !dropPredictor.majorDropTimes.isEmpty()){
        for(float cue : dropPredictor.majorDropTimes){
          if(cue<=before) continue;
          if(cue<=pos){
            if(before>=0 && !jump) drop();
          } else {
            // Reach full 0.65s before the next usable cue. Ignore close pairs.
            float until=(cue-pos)*.001;
            float pouring=turn<0 ? since : turn-1;
            if(pouring+until<4) continue;
            fill=max(fill,constrain(pouring/(pouring+until-.65),0,1));
            break;
          }
        }
      } else if(newTick() && analyzer.kick.hit && bass>max(.45,baseline*1.5)) drop();
      baseline=lerp(baseline,bass,1-exp(-dt*1.5));
    }
    render(pg);
  }
  void accent(){pulseAge=0; kick=1; drop();}
  void applyController(Controller c){
    // Controller axes are in screen coordinates, including the virtual pad.
    orbit+=(2*c.lx/width-1)*.042; pitch=constrain(pitch+(2*c.ly/height-1)*.02,-.65,.65);
    zoom.nudgeNorm((1-2*c.ry/height)*.016); strength.nudgeNorm((2*c.rx/width-1)*.016);
    if(c.aJustPressed)accent();
    if(!c.lbButton && c.xJustPressed) sky=1-sky;
  }
  boolean claimsKey(char k){return " []jkluyrx".indexOf(k)>=0;}
  void handleKey(char k){
    if(k==' ' && !clickForwardedAsSpace) accent();
    if(k=='['||k==']')sky=1-sky;
    if(k=='j'||k=='l') orbit+=k=='j'?-.2:.2;
    if(k=='k'||k=='u') zoom.nudgeNorm(k=='k'?-.08:.08);
    if(k=='y'||k=='r') strength.nudgeNorm(k=='y'?-.1:.1);
    if(k=='x'){
      for(SceneParam param:params)param.reset();
      pitch=orbit=0; sky=0;
    }
  }
  void handleMousePressed(int button,float x,float y){
    if(button==LEFT){pulseAge=0; kick=1;}
  }
  void handleMouseDragged(int button,float x,float y){
    orbit+=(mouseX-pmouseX)*.005;
    pitch=constrain(pitch+(mouseY-pmouseY)*.004,-.65,.65);
  }
  void handleMouseWheel(int delta){zoom.nudgeNorm(-delta*.055);}
  String[] getCodeLines(){return new String[]{
    "Meridian   "+round(fill*100)+"%   "+(sky==0?"Borealis":"Ember"),
    "[ ] sky   Space pulse / flip when full",
    "j/l orbit   k/u zoom   y/r response   x reset"};}
  ControllerLayout[] getControllerLayout(){return new ControllerLayout[]{
    new ControllerLayout("LStick","Orbit / tilt"), new ControllerLayout("RStick","Response / zoom"),
    new ControllerLayout("A","Pulse / flip when full"),
    new ControllerLayout("X","Palette")};}

  // A mirrored 42-band spectrum, with one fine tick between adjacent bands.
  void dial(PGraphics pg,float radius,float spin){
    pg.pushStyle(); pg.pushMatrix(); pg.rotateZ(spin);
    pg.noFill(); pg.strokeWeight(1.8);
    pg.stroke(120,196,245,155);
    pg.ellipse(0,0,radius*2,radius*2);
    pg.ellipse(0,0,radius*1.95,radius*1.95);
    pg.beginShape(LINES);
    for(int i=0;i<168;i++){
      int band=i/2;
      float v=min(1,bins[band<42?band:83-band]*strength.value);
      float a=TWO_PI*i/168, x=cos(a), y=sin(a);
      float len=radius*((i%2==0?.022:.009)+(.15*v+.026*kick)*(i%2==0?1:.45));
      if(i%14==0)pg.stroke(255,202,118,235);
      else pg.stroke(138+117*v,195+55*v,255,95+150*v);
      pg.vertex(x*radius,y*radius); pg.vertex(x*(radius+len),y*(radius+len));
    }
    pg.endShape();
    pg.popMatrix();pg.popStyle();
  }

  java.util.Random grains=new java.util.Random();
 float radius(float y){return .048f+.785f*(.5f-.5f*cos(PI*min(1,y/1.22f)))-.087f*sq(max(0,(y-1.22f)/.45f));}
 // Invert the volume of a solid of revolution.
 float heightFor(float fraction){
   float total=0;
   for(int i=1;i<=165;i++)total+=sq(radius(i*.01f)-.028f);
   float remaining=total*fraction;
   for(int i=1;i<=165;i++){
     float area=sq(radius(i*.01f)-.028f);
     if(remaining<=area)return (i-1+remaining/area)*.01f;
     remaining-=area;
   }
   return 1.65f;
 }
 void pile(PGraphics pg,float startHeight,float endHeight,float peak){
   mat.set("part",1);mat.set("startY",startHeight);mat.set("endY",endHeight);mat.set("peak",peak);pg.shape(sand);flushGL(pg);
 }
 void flushGL(PGraphics pg){((PGraphicsOpenGL)pg).flush();}
 void render(PGraphics pg){
   float t=constrain(turn/.85f,0,1);
   float angle=t>=1?0:PI*t*t*(3-2*t);
   float flash=turn<0?0:exp(-turn*4);
   float yaw=orbit+.19f*sin(since*.65f);
   if(turn>=0) roll=rollStart+PI*t*t*(3-2*t);
   pg.background(4);
   pg.hint(DISABLE_DEPTH_TEST);
   pg.noLights(); pg.noStroke(); pg.fill(255);
   starfield.set("resolution",float(pg.pixelWidth),float(pg.pixelHeight));
   starfield.set("drift",yaw*.18f);
   starfield.set("ember",float(sky));
   starfield.set("music",low*strength.value,mid*strength.value,treble*strength.value);
   starfield.set("motion",roll,phase,pulseAge,kick*strength.value);
   pg.shader(starfield);
   pg.rect(0,0,pg.width,pg.height);
   pg.resetShader();
   pg.hint(ENABLE_DEPTH_TEST);
   pg.pushMatrix(); pg.translate(pg.width/2,pg.height/2);
   pg.pushMatrix();
   pg.rotateX(.2+pitch*.3); pg.rotateY(.27*sin(phase));
   dial(pg,min(pg.width,pg.height)*(.397+.021*low*strength.value),phase+roll);
   pg.popMatrix();
   pg.rotateX(-.15f+pitch); pg.rotateY(yaw);
   pg.rotateZ(angle);pg.rotateY(.7854f);
   pg.scale(min(pg.height,pg.width)*zoom.value*(1+.036*kick*strength.value)/6.5f);pg.lights();pg.noStroke();pg.shader(mat);
   mat.set("warmth",warmth.value);mat.set("flash",flash);mat.set("part",0);
   pg.shape(posts);pg.shape(crown);pg.shape(studs);
   pg.pushMatrix();pg.rotateX(PI);pg.shape(crown);pg.shape(studs);pg.popMatrix();flushGL(pg);
   float settle=constrain((turn-.55f)/.45f,0,1);
   if(turn<0)settle=1;
   float capacity=.64f;
   if(fill<1) {
     pg.pushMatrix();if(turn<0||t>=1)pg.scale(1,-1,1);
     float base=lerp(heightFor(1-capacity),0,settle);
     if(settle==0)pile(pg,1.65f,base,-.22f);
     else pile(pg,base,lerp(1.65f,heightFor(capacity*(1-fill)),settle),0);
     pg.popMatrix();
   }
   float floor=heightFor(1-capacity*fill);
   float mound=min(.22f,fill*2);
   if(fill>0)pile(pg,1.65f,floor,-mound);
   pg.resetShader();
   if(fill<1 && settle==1){
     pg.noLights();pg.strokeWeight(.014f);pg.beginShape(POINTS);
     grains.setSeed(34);
     for(int i=0;i<320;i++){
       float f=(grains.nextFloat()+since*2.2f)%1;
       float y=f*f*(floor-mound);
       pg.stroke(255,155+97*grains.nextFloat(),56+120*grains.nextFloat());
       pg.vertex((float)grains.nextGaussian()*.009f,y,(float)grains.nextGaussian()*.009f);
     }
     pg.endShape();pg.lights();
   }
   pg.noStroke();pg.shader(mat);mat.set("part",2);pg.shape(glass);flushGL(pg);pg.resetShader();pg.popMatrix();
   pg.noLights();
 }
}
