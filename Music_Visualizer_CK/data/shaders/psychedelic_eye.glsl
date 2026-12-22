// One pass. Distances are measured in iris radii.
#ifdef GL_ES
precision highp float;
#endif
uniform vec2 u_resolution;
uniform float u_time, u_bass, u_mid, u_high, u_beat;
uniform vec3 u_hues;
uniform vec4 u_style; // rotation, detail, geometry, calm factor

vec3 dye(float h) {
    vec3 rgb = abs(fract(h + vec3(0., .66667, .33333))*6. - 3.);
    return .065 + .935*clamp(rgb - 1., 0., 1.);
}

float glow(float d, float w) {
    float x = d/w;
    return 1./(1. + x*x);
}

// Fold each polygon into a single side, then measure its concentric bands.
float carving(float a, float r, float sides, float width) {
    float sector = 6.2831853/sides;
    float edge = r*cos(mod(a + .5*sector, sector) - .5*sector);
    return glow(fract(edge*4.) - .5, width);
}

void main() {
    float scale = min(.32*u_resolution.y, .18*u_resolution.x);
    vec2 p = (gl_FragCoord.xy - .5*u_resolution)/scale;
    float px = 1.5/scale;
    float r = length(p);
    float a = atan(p.y, p.x + .00001);
    float spin = u_style.x;
    float pulse = u_beat*u_style.w;
    vec3 silk = dye(u_hues.x);
    vec3 shade = dye(u_hues.y);
    vec3 metal = dye(u_hues.z);

    // Nested eyelid contours continue into the surrounding field.
    float lid = abs(p.y) + .205*p.x*p.x - 1.065;
    float ripple = .5 + .5*cos(24.*lid - 1.7*u_time + 2.*sin(8.*a));
    float rays = .5 + .5*cos(48.*a + 3.*sin(12.*a + spin) - 5.*r);
    vec3 col = vec3(.009,.004,.03) + shade*glow(lid,.54)*
        (.12 + .22*ripple + (.16 + .32*u_mid)*rays);
    col += silk*glow(lid,.085)*.52 + (metal+.38)*glow(lid,.012);
    col += metal*.48*glow(lid-.145,.009)*rays;

    if (r < 1.08) {
        float pupil = .29 + .28*u_bass + .018*sin(1.9*u_time) - .045*pulse;
        float t = clamp((r-pupil)/(1.-pupil),0.,1.);
        float twist = sin(10.*a + spin + 6.*t);
        float strand = 74.*a + 5.*twist + 2.*sin(29.*a - 4.*t);
        float fibre = .5 + .5*cos(strand);
        float fine = .5 + .5*cos(121.*a - 6.*twist + 9.*t);
        vec3 iris = mix(metal, silk, smoothstep(.0,.42,t));
        iris = mix(iris, shade, smoothstep(.38,1.,t));
        iris *= (.25 + .63*fibre + fine*fibre*u_style.y*(.32+u_high))
              * (1. - .65*t*t);

        float sides = u_style.z < .5 ? 6. : (u_style.z < 1.5 ? 3. : 48.);
        float line = max(.032, 2.*px);
        float lace = carving(a+spin,r,sides,line)*carving(a-spin,r,sides,.19);
        iris += (metal+.32)*lace*(.55+.45*u_style.y);
        iris += (silk+.42)*glow(t - 1.2*(1.-u_beat),.075)*pulse*1.7;
        iris += (metal+.25)*glow(r-pupil,.022);
        iris = mix(vec3(.006,.002,.023),iris,smoothstep(pupil-px,pupil+px,r));
        col = mix(col,iris,1.-smoothstep(.98,1.,r));
        col += (silk+.45)*glow(r-.99,.011);

        // Paired catchlights sit on the cornea, independent of iris rotation.
        vec2 q = p - vec2(-.29,.32);
        col += vec3(1.,1.,1.2)*(glow(length(q),.055)
             + .85*glow(length(q-vec2(.115,.055)),.024));
    }
    gl_FragColor = vec4(col,1.);
}
