#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_COLOR_SHADER
varying vec3 surface;
varying vec3 eye;
varying vec4 vertColor;
uniform float phase;
uniform float energy;
uniform float charge;

vec3 spectrum(float t) {
  return 0.53 + 0.47*cos(t + vec3(0.0, 2.1, 4.2));
}

// Trace through the unit shell to the first hit on a concentric opal.
vec3 opal(vec3 p, vec3 ray) {
  float b = dot(p, ray);
  float d = b*b - 1.0 + 0.62*0.62;
  if (d < 0.0) return vec3(0.015,0.055,0.14);
  vec3 q = normalize(p + ray*(-b-sqrt(d)));
  float wave = 10.0*q.y + 3.0*sin(4.0*q.x+phase) + 2.0*q.z;
  return (0.3+0.9*sqrt(d))*spectrum(wave+phase) +
         pow(0.5+0.5*cos(2.0*wave),12.0)*vec3(0.65,0.9,1.0);
}

void main() {
  vec3 n = normalize(surface);
  vec3 v = normalize(eye-n);
  vec3 ray = refract(-v,n,0.68);
  vec3 back = n - 2.0*dot(n,ray)*ray;
  vec3 gem = opal(n,ray) + 0.32*opal(back,reflect(ray,back));
  float rim = pow(1.0-max(dot(n,v),0.0),2.0);
  vec3 r = reflect(-v,n);
  float glint = pow(max(dot(r,normalize(vec3(-0.4,0.8,0.5))),0.0),48.0);
  float ribbon = smoothstep(0.12,0.14,abs(n.y+0.18*sin(5.0*n.x)));
  vec3 shell = mix(vertColor.rgb,gem*(1.1+energy),ribbon);
  shell += 0.38*exp(-18.0*abs(r.y-0.35)) + 1.3*glint;
  shell += rim*mix(vec3(0.4,0.9,1.0),vec3(1.0,0.5,0.12),charge);
  gl_FragColor = vec4(shell,vertColor.a);
}
