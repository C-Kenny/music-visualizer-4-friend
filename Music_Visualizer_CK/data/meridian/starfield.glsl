#ifdef GL_ES
precision highp float;
#endif
uniform vec2 resolution;
uniform vec3 music;
uniform vec4 motion;
uniform float drift, ember;
vec3 hash(vec2 p){
 vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
 a+=dot(a,a.yzx+33.33);
 return fract((a.xxy+a.yzz)*a.zyx);
}
float noise2(vec2 p){
 vec2 i=floor(p), f=fract(p);
 f=f*f*(3.-2.*f);
 return mix(mix(hash(i).x,hash(i+vec2(1,0)).x,f.x),
            mix(hash(i+vec2(0,1)).x,hash(i+1.).x,f.x),f.y);
}
float cloud(vec2 p){
 float v=0.,amp=.45;
 for(int j=0;j<9;j++){
   v+=amp*noise2(p);
   p=mat2(1.67,1.23,-1.23,1.67)*p+17.;
   amp*=.56;
 }
 return v;
}
vec3 stars(vec2 uv,float cells,float seed,float size){
 vec2 p=uv*cells+seed;
 vec3 h=hash(floor(p));
 vec2 d=abs(fract(p)-.15-.70*h.xy)*resolution.y/cells;
 float r=length(d)/size;
 float b=pow(h.z,4.);
 float core=1.-smoothstep(.2,1.55,r);
 float halo=.32*exp(-.55*r);
 float rays=.44*pow(b,6.)*exp(-min(d.x,d.y)*1.8-.15*r);
 return mix(vec3(.65,.85,1.),vec3(1.,.89,.72),h.y)*b*(core+halo+rays);
}
void main(){
 vec2 uv=(gl_FragCoord.xy-.5*resolution)/resolution.y;
 float radius=length(uv);
 float wave=exp(-80.*abs(radius-motion.z*.92))*(1.-smoothstep(.12,.94,motion.z));
 float a=motion.x+.08*sin(motion.y)+.06*music.y*radius;
 vec2 p=mat2(cos(a),sin(a),-sin(a),cos(a))*uv;
 p*=1.-.045*motion.w-.036*wave;
 p+=vec2(drift,.08*sin(motion.y));
 float warp=cloud(p*3.1+8.);
 float dust=cloud(p*7.5+vec2(3.*warp,warp));
 float gas=cloud(p*13.+dust*1.7);
 float lane=p.y-.43*p.x+.17*sin(4.*p.x)+.6*(warp-.5)+.18*(dust-.5);
 float veil=exp(-5.*abs(lane));
 float ridge=exp(-28.*abs(lane+.09*(gas-.5)));
 float outer=smoothstep(.09,.55,abs(uv.x));
 float glow=(.12+.88*outer)*(.6*veil+ridge)*pow(max(0.,gas*1.6),3.);
 vec3 cold=mix(vec3(.23,.11,.54),vec3(.04,.82,1.),smoothstep(.35,.68,dust));
 vec3 warm=mix(vec3(.55,.045,.17),vec3(1.,.56,.16),smoothstep(.35,.68,dust));
 vec3 c=vec3(.009,.018,.047)+mix(cold,warm,ember)*glow*(.79+.72*music.x+.44*motion.w);
 float size=max(1.,resolution.y/1200.);
 c+= (.4+.6*outer)*(.68+1.22*music.z)*(stars(p,42.,7.,size)*.62+stars(p,13.,93.,size*1.55));
 c+=wave*vec3(.19,.43,.55);
 gl_FragColor=vec4(c,1.);
}
