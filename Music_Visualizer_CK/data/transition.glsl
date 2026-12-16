#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_TEXTURE_SHADER
uniform sampler2D texture;
uniform sampler2D outgoing;
varying vec4 vertTexCoord;
uniform float progress;
uniform float aspect;
uniform int mode;

float hashCell(vec2 p) {
  return fract(sin(dot(p,vec2(127.1,311.7))) * 43758.5453);
}

void main() {
  vec2 uv = vertTexCoord.st;
  vec2 scale = vec2(aspect,1.);
  vec2 p = (uv-.5)*scale;
  float r = length(p);
  float radius = .5*length(scale);
  float t = smoothstep(0.,1.,progress);
  float peak = 4.*t*(1.-t);
  float blend = t;
  vec2 a = uv, b = uv;
  if (mode == 1 || mode == 5) {
    // Moving water front or a lens with a narrow refractive rim.
    float d = r - mix(-.2,radius+.2,t);
    float rim = exp(-abs(d)*24.)*peak;
    blend = 1.-smoothstep(-.04,.04,d);
    vec2 bend = p / scale * rim * (mode == 1 ? .32*sin(90.*d) : .65);
    a += bend;
    b -= bend;
    if (mode == 5) b = .5+(b-.5)*(.42+.58*t);
  } else if (mode == 2) {
    float angle = peak*3./(1.+4.*r);
    vec2 q = mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*p;
    a = b = .5 + q/scale*(1.+peak*4.);
    blend = smoothstep(.38,.62,t);
  } else if (mode == 3) {
    float wedge = .5235988;
    float angle = abs(mod(atan(p.y,p.x+.00001)+peak+wedge,2.*wedge)-wedge);
    vec2 fold = r*vec2(cos(angle),sin(angle))/scale;
    a = b = mix(uv,.5+fold,peak);
    blend = smoothstep(.35,.65,t);
  } else if (mode == 4) {
    vec3 rgb = texture2D(outgoing,uv).rgb;
    float order = dot(rgb,vec3(.12,.32,.56));
    blend = smoothstep(order-.12,order+.12,mix(-.13,1.13,t));
  } else {
    // Staggered panes drift outwards, exposing the live image in the gaps.
    vec2 grid = p*11.;
    vec2 cell = floor(grid);
    float phase = smoothstep(0.,1.,clamp(1.7*t-.7*hashCell(cell),0.,1.));
    vec2 local = (fract(grid)-.5)/max(.001,1.-phase);
    a = uv + (local - (fract(grid)-.5))/(11.*scale);
    float edge = max(abs(local.x),abs(local.y));
    blend = max(phase,smoothstep(.50,.53,edge));
  }
  // Mirror at the edges instead of stretching the outermost pixels.
  a = 1.-abs(mod(a,2.)-1.);
  b = 1.-abs(mod(b,2.)-1.);
  gl_FragColor = mix(texture2D(outgoing,a),texture2D(texture,b),blend);
}
