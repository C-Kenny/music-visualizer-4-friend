#define PROCESSING_LIGHT_SHADER
varying vec3 N,P;
uniform int part;
uniform float flash;
uniform float warmth;
void main(){
 vec3 n=normalize(N);
 float k=dot(n,normalize(vec3(-.6,.8,.5)));
 float a=atan(n.x,n.z);
 float b=pow(abs(cos(3.*a+.9+n.y)),12.);
 float s=pow(max(0.,dot(n,normalize(vec3(-.38,.42,.83)))),38.);
 vec3 gold=mix(vec3(.56,.72,.88),vec3(1.,.62,.24),warmth);
 vec3 c=gold*(.18+.34*k+.43*b+.29*abs(n.y))+mix(vec3(.94,.99,1.),vec3(1.,.92,.64),warmth)*(s+.33*pow(b,6.))+vec3(.22,.36,.43)*max(0.,n.x);
 if(part==1){
   float grain=fract(sin(dot(floor(P*470.),vec3(12.9898,78.233,51.23)))*43758.5453);
   c=mix(vec3(.64,.18,.03),vec3(1.,.84,.38),clamp(.52+.42*k+.33*(grain-.5),0.,1.));
   // Mostly matte grains, with a continuous tail of warm highlights.
   float glint=pow(grain,32.)*(.09+.17*max(0.,k));
   c*=1.-.18*pow(1.-grain,5.);
   c+=vec3(1.,.86,.56)*glint;
   c+=.13*pow(.5+.5*sin(P.y*74.+P.x*4.),3.);
 }
 if(part==2){
   if(n.z<0.)discard;
   float edge=pow(1.-n.z,2.);
   float stripe=pow(max(0.,cos(a+.79+.15*n.y)),185.)+.55*pow(max(0.,cos(a-1.04)),260.);
   float opacity=.045+.92*edge+stripe*(.19+.45*abs(n.y))+s*.67;
   gl_FragColor=vec4(vec3(.63,.89,1.)+flash*.4,min(1.,opacity));return;
 }
 gl_FragColor=vec4(c+flash*gold*.65,1.);
}
