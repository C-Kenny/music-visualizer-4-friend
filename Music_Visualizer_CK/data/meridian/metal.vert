#define PROCESSING_LIGHT_SHADER
uniform mat4 transform;
uniform mat3 normalMatrix;
uniform int part;
uniform float startY,endY,peak;
attribute vec4 position;
attribute vec3 normal;
varying vec3 N,P;
float radius(float y){
 return .048+.785*(.5-.5*cos(3.14159265*min(y/1.22,1.)))-.087*pow(max(0.,(y-1.22)/.45),2.);
}
void main(){
 vec3 p=position.xyz;
 vec3 n=normal;
 if(part==1){
   float r=length(p.xz);
   float y=mix(startY,endY,p.y);
   y+=peak*(1.-r)*step(.999,p.y);
   p.xz*=max(.006,radius(y)-.028);
   p.y=y;
   vec2 dir=p.xz/max(.001,length(p.xz));
   float slope=(radius(y+.001)-radius(y-.001))*500.;
   n=r<.999?normalize(vec3(dir.x,-slope,dir.y)):normalize(vec3(abs(peak)*dir.x,sign(endY-startY),abs(peak)*dir.y));
 }
 P=p;
 N=normalMatrix*n;
 gl_Position=transform*vec4(p,1.);
}
