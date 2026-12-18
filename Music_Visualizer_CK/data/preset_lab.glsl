#ifdef GL_ES
precision highp float;
#endif
uniform vec2 uResolution;
uniform float uTime, uPulse, uBass, uMid, uHigh, uHue, uDensity, uTwist, uGlow, uMode;

const float TAU = 6.2831853;
vec3 ink(float offset) {
    vec3 c = 0.54 + 0.46*cos(TAU*(uHue + offset + vec3(0.0, -0.33333, 0.33333)));
    return c*c;
}

// Narrow filament and soft halo share one distance field.
float neon(float d) {
    // The pulse changes only the light around each filament, never its path.
    float core = exp2(-75.0*d/(1.0+0.60*uPulse));
    float halo = exp2(-12.0*d);
    return (1.0+0.55*uPulse)*core + (0.26+0.16*uPulse)*halo;
}

vec3 vault(vec2 p) {
    p -= 0.15*vec2(sin(0.43*uTime), cos(0.57*uTime));
    float r = max(length(p), 0.025);
    float z = -log(r);
    float angle = atan(p.y, p.x + 0.000001);
    // Whole numbers close the ribs at the polar seam.
    float ribs = floor(uDensity + 0.5);
    float phase = angle + 0.13*uTime + 0.32*uTwist*z;
    float spoke = cos(ribs*phase);
    float travel = 2.35*z + uTime + 0.13*spoke;
    float ring = abs(fract(travel)-0.5);
    float rail = abs(sin(0.5*ribs*phase));
    float wave = 0.5 + 0.5*cos(3.0*phase + z*4.0 - uTime);
    vec3 c = ink(0.1*z + 0.12*wave)*(0.08 + neon(ring)*(0.55 + uBass));
    c += ink(0.48 - 0.12*wave)*neon(rail)*(0.85 + uMid);
    c += vec3(1.0,0.91,0.78)*neon(ring)*neon(rail)*(1.0 + 2.0*uHigh);
    return c*smoothstep(0.07,0.52,r);
}

vec3 silk(vec2 p) {
    vec3 c = vec3(0.0);
    // Far folds slide slowly. Near folds pass over them with opaque cores.
    for (int i=0; i<5; ++i) {
        float layer = float(i);
        float t = uTime*(0.36 + layer*0.15);
        float x = p.x*(1.3 + 0.07*uDensity) + t + 1.7*layer;
        float y = 0.23*(layer-2.0) + 0.30*sin(x)
                + 0.13*sin(1.65*x - 1.8*t + uTwist*p.x);
        float span = 0.035 + 0.14*(0.5+0.5*cos(x+t));
        float v = (p.y-y)/span;
        float edge = abs(abs(v)-1.0);
        float mask = 1.0 - smoothstep(0.94,1.0,abs(v));
        float grain = 0.5 + 0.5*cos(v*uDensity + x);
        vec3 dye = ink(0.085*layer + 0.13*v + 0.05*sin(x));
        c = mix(c,dye*(0.18 + (0.46 + 0.20*uMid + 0.36*uPulse)*grain + 0.3*v*v),mask);
        c += ink(0.08*layer+0.3)*neon(edge*0.22)*(0.67+uHigh+0.28*uBass);
    }
    return c;
}

void main() {
    vec2 p = (2.0*gl_FragCoord.xy-uResolution)/uResolution.y;
    vec3 c;
    if (uMode <= 0.0) c = vault(p);
    else if (uMode >= 1.0) c = silk(p);
    else c = mix(vault(p), silk(p), uMode);
    c *= (0.43 + uGlow)/(1.0 + 0.24*dot(p,p));
    gl_FragColor = vec4(1.0-exp(-c) + vec3(0.007,0.009,0.025),1.0);
}
