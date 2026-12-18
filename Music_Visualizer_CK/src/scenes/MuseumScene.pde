// M Plus One Museum. The five exhibits share a fixed projection and brass
// proscenium. A closing pair of doors hides each change of perspective.
class MuseumScene implements IScene {
  final SceneParam[] knobs = {
    new SceneParam("room", "Gallery (0 tour)", 0, 5, 0),
    new SceneParam("visit", "Seconds per room", 6, 36, 14)
  };
  final int[] driftInk = { #10142A, #3558AC, #FFFAE5, #EDB14A };
  float tour, motion, pulse;
  public SceneParam[] getParams() { return knobs; }
  // Hidden 2026-12-19: the user judged this proof of concept no longer
  // relevant. Code kept; reachable via .devscene and the web picker.
  public boolean inRotation() { return false; }
  public boolean rendersEveryFrame() { return true; }
  public void onEnter() { tour = motion = pulse = 0; }
  public void onExit() {}
  public void handleKey(char k) {}
  public void applyController(Controller c) {}
  public String[] getCodeLines() { return new String[] { "M + 1 Museum", "Ames / Steps / Drift / Eye / Droste" }; }
  public ControllerLayout[] getControllerLayout() { return null; }

  public void drawScene(PGraphics pg) {
    float dt = frameClock.frameSeconds;
    tour = (tour + dt / knobs[1].value) % 5;
    motion = (motion + dt) % 840;
    pulse = beatOnce() ? 1 : pulse * exp(-6 * dt);
    int selected = round(knobs[0].value);
    int room = selected == 0 ? floor(tour) : selected - 1;
    pg.pushStyle();
    pg.pushMatrix();
    pg.colorMode(RGB, 255);
    pg.rectMode(CENTER);
    pg.ellipseMode(CENTER);
    pg.noStroke();
    pg.background(#0C1422);
    pg.translate(pg.width/2.0, pg.height/2.0);
    float unit = min(pg.width/960.0, pg.height/540.0);
    pg.scale(unit);
    float edge = pg.width/(2*unit);
    // Receding ribs and illuminated floor strips.
    for (int i=12; i>=0; i--) {
      float w = 396 + i*i*3;
      pg.fill(i%2==0 ? #17293A : #233749);
      pg.rect(0,0,2*w,w*1.1);
      pg.fill(#ECC688, 110 + 90*analyzer.high);
      pg.rect(0,w*0.55,w*1.6,2);
    }
    pg.fill(#D5AE70);
    pg.rect(0,0,766,414);
    pg.fill(#0F192B);
    pg.rect(0,0,760,408);
    switch(room) {
      case 0: ames(pg); break;
      case 1: stairs(pg); break;
      case 2: drift(pg); break;
      case 3: sculpture(pg); break;
      case 4: droste(pg); break;
    }
    float phase = tour%1;
    float gate = selected==0 ? max(0,1-min(phase,1-phase)*knobs[1].value*2) : 0;
    if (gate>0) {
      float span = edge*gate*gate;
      for (int side=-1; side<=1; side+=2) {
        pg.fill(#142134);
        pg.rect(side*(edge-span/2),0,span+2,pg.height/unit);
        pg.fill(#D5AE70);
        pg.rect(side*(edge-span),0,3,pg.height/unit);
      }
    }
    for (int i=0; i<5; i++) {
      pg.fill(i==room ? #FFD390 : #536579);
      pg.rect((i-2)*21,-236,14,4);
    }
    pg.popMatrix();
    pg.popStyle();
  }

  void marble(PGraphics pg, float x, float y, float r, int ink) {
    pg.fill(ink,45);
    pg.circle(x,y,r*2.4);
    pg.fill(ink);
    pg.circle(x,y,r*2);
    pg.fill(#FFFFFF,190);
    pg.circle(x-r*.32,y-r*.37,r*.48);
  }

  // Interpolate from forced perspective to a plan view with equal radii.
  void ames(PGraphics pg) {
    float reveal = constrain(1.8*sin(motion*TWO_PI/14-2),0,1);
    pg.fill(#426076);
    pg.quad(-310,-160,310,-160,310,75-190*reveal,-310,75);
    for(int j=0;j<6;j++) for(int i=0;i<12;i++) {
      pg.fill((i+j)%2==0 ? #ADC5BD : #294051);
      pg.beginShape();
      for(int k=0;k<4;k++) {
        float u=(i+((k==1||k==2)?1:0))/12.0;
        float v=(j+(k>=2?1:0))/6.0;
        pg.vertex((u-.5)*(620+120*v),75+118*v-190*reveal*u*(1-v));
      }
      pg.endShape(CLOSE);
    }
    for(int i=-1;i<=1;i+=2) {
      float x=i*241*cos(motion*TWO_PI/7);
      float r=47+x*.12*(1-reveal);
      float y=99-150*reveal*(.5+x/620)-r-24*pulse;
      marble(pg,x,y+i*22,r,i<0 ? #FF9669 : #6EE5DE);
    }
  }

  // Each slab has a visible riser. A closed projected diamond hides the
  // missing height at the joins. The bead hops onto each successive tread.
  void stairs(PGraphics pg) {
    float step=(motion*4)%32;
    for(int i=0;i<32;i++) {
      float a=i/8.0;
      float x=260*(abs(a-2)-1);
      float y=114*(1-abs((a+1)%4-2));
      pg.fill(#39536A);
      pg.rect(x,y+25,65,51);
      pg.fill(#EDBD79);
      pg.rect(x,y+5,65,9);
      pg.fill(#EDE3C6);
      pg.rect(x,y,65,15);
    }
    float a=step/8;
    marble(pg,260*(abs(a-2)-1),114*(1-abs((a+1)%4-2))-24-18*sin(PI*(step%1)),15+4*pulse,#FF795A);
  }

  // Deliberately stationary. Alternating luminance order reverses drift.
  void drift(PGraphics pg) {
    for(int i=-2;i<=2;i++) for(int j=-1;j<=1;j++) {
      float x=i*145, y=j*133;
      for(int ring=3;ring>0;ring--) {
        float r=ring*21;
        for(int k=0;k<48;k++) {
          float a=k*TWO_PI/48, b=(k+1)*TWO_PI/48;
          pg.fill(driftInk[((i+j+ring)%2==0 ? k : 48-k)%4]);
          pg.quad(x+r*cos(a),y+r*sin(a),x+r*cos(b),y+r*sin(b),
            x+(r-21)*cos(b),y+(r-21)*sin(b),x+(r-21)*cos(a),y+(r-21)*sin(a));
        }
      }
    }
  }

  // Scatter beads along sight lines. Only the frontal view resolves an eye.
  void sculpture(PGraphics pg) {
    float angle=1.15*pow(sin(motion*PI/7),3);
    for(int i=0;i<288;i++) {
      float a=i*TWO_PI/96;
      float x=i<192 ? 276*cos(a) : 85*cos(a);
      float y=i<192 ? (128-i/96*15)*sin(a)*abs(sin(a)) : 85*sin(a);
      float z=175*sin(i*93.7);
      pg.fill(i<192 ? #F4C285 : #66DFDC);
      pg.circle(x*cos(angle)+z*sin(angle),y+z*.3*sin(angle),7+3*analyzer.mid);
    }
    marble(pg,0,0,26+7*pulse,#66DFDC);
  }

  void droste(PGraphics pg) {
    float zoom=pow(2,(motion/3)%1);
    for(int i=0;i<9;i++) {
      float w=370*zoom/pow(2,i);
      if(w>370) continue;
      pg.fill(#E5B878);
      pg.rect(0,0,2*w,w);
      pg.fill(#22394B);
      pg.rect(0,0,1.95*w,.95*w);
      pg.fill(#101B2A);
      pg.quad(-w*.96,w*.47,w*.96,w*.47,w*.5,w*.25,-w*.5,w*.25);
      marble(pg,-w*.72,w*.16,w*.09,#FB9668);
      marble(pg,w*.72,w*(.16-.08*pulse),w*.09,#62E3D7);
    }
  }
}
