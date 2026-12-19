// Light scattered through a rotating cut stone. Coordinates in screen heights.
#ifdef GL_ES
precision highp float;
#endif
uniform vec2 u_resolution;
uniform float u_time, u_bass, u_mid, u_high, u_beat;
uniform vec4 u_music; // kick, snare, hats, vocal presence
uniform vec4 u_lens;  // rotation, figure amount, drift, signal
const float sector = 1.04719755;

float hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float dust(vec2 p, float t, float density) {
  vec2 uv = p*density + vec2(.065,-.11)*t;
  vec2 id = floor(uv);
  float h = hash(id);
  vec2 d = fract(uv)-.5 + .32*sin(vec2(71.,113.)*h+t*vec2(.13,.17));
  float size = max(.019, density/u_resolution.y);
  float twinkle = .5+.5*sin(81.*h+t*(1.+h));
  return smoothstep(.52,1.,h)*exp(-dot(d,d)/(size*size))*
         (.16+twinkle*twinkle*(.37+u_music.z*.8+u_high*.12));
}
vec3 spectrum(float phase) {
  return .54+.46*cos(phase+vec3(0.,2.09,4.19));
}
// Fold into six wedges. Each wedge has a kite-shaped crown and two
// triangular bevels. Sample a different reflected light band on each plane.
vec3 jewel(float angle, float r, float t) {
  float a = mod(angle+.5*sector,sector)-.5*sector;
  float face = angle-a;
  vec2 f = vec2(cos(a),abs(sin(a)))*r;
  float edge = .8660254-f.x;
  float cut = f.x-.43+f.y;
  float plane = step(0.,cut)*sign(a);
  float light = face+.58*plane+.43*t;
  vec2 ray = f*vec2(4.,7.)+plane*vec2(1.7,-2.4);
  float bend = dot(ray,vec2(cos(light),sin(light)))+light*3.;
  vec3 glass = mix(vec3(.03,.09,.23),vec3(.21,.79,1.),.5+.5*cos(light*2.+plane));
  glass *= .47+.34*cos(bend)+.19*cos(bend*3.);
  glass += spectrum(bend+light)*(.16+.37*pow(.5+.5*sin(bend),6.));
  float ridge = min(abs(cut),min(abs(.5*f.x-.8660254*f.y),max(f.y,-cut)));
  float glint = exp(-42.*ridge)+exp(-55.*abs(edge));
  glass += vec3(.64,.88,1.)*glint*(.38+.4*u_music.y+.28*cos(light));
  glass += .65*pow(.5+.5*cos(2.*light+bend*.36),18.);
  return glass;
}
void main() {
  vec2 p = (gl_FragCoord.xy-.5*u_resolution)/min(u_resolution.x,u_resolution.y);
  float t = u_time, r = length(p);
  float a = atan(p.y,p.x+.000001);
  float song = clamp(.65*u_bass+.35*u_mid,0.,1.);
  float quiet = 1.-.58*u_lens.y;
  float axis = a-u_lens.x;
  float drift = u_lens.z*.002;
  float ripple = sin(5.*a+drift+2.*r)+.45*sin(9.*a-.17*t-3.*r);
  float beam = .5+.5*cos(6.*axis+.36*ripple);
  float veil = .5+.5*sin(3.*a+.21*t+2.*ripple);
  float scatter = exp(-r*(4.7-1.35*song-.6*u_music.x));
  float shafts = pow(beam,8.)*(.16+.34*veil)+.19*pow(.5+.5*cos(19.*axis+ripple),12.);
  vec3 ice = mix(vec3(.09,.46,.95),vec3(.78,.24,.62),.5+.45*sin(2.*a+.14*t)+.05*u_music.w);
  ice = mix(ice,vec3(1.,.52,.22),.32*u_music.w);
  vec3 col = vec3(.004,.009,.028)+vec3(.026,.042,.108)*exp(-3.*r)*(.65+.35*veil);
  col += ice*(.21+.75*shafts)*scatter*(.58+song+.22*u_beat)*quiet;
  col += spectrum(5.*axis+.15*t+8.*r)*pow(beam,36.)*scatter*.23*quiet;
  col += vec3(.67,.84,1.)*(dust(p,t,12.)+.47*dust(p,t*.63,22.))*(.35+veil*.65);
  float size = (.077+.012*song+.008*u_beat)*(1.-.64*u_lens.y);
  float rad = r/size;
  col += vec3(.18,.52,.95)*exp(-1.45*rad)*(.8+u_music.x+.45*u_lens.w)*quiet;
  if (rad<1.03) {
    float edge = rad*cos(mod(axis+.5*sector,sector)-.5*sector);
    vec3 gem = jewel(axis,rad,t)*(.78+.2*u_beat+.38*u_lens.w)*quiet;
    col = mix(col,gem,1.-smoothstep(.85,.88,edge));
  }
  col += vec3(.38,.65,.95)*u_lens.w*exp(-6.*r);
  float grain = (hash(gl_FragCoord.xy)-.5)/255.;
  gl_FragColor = vec4(col+grain,1.);
}
