#ifdef GL_ES
precision highp float;
#endif
uniform vec2 u_resolution, u_layers, u_grade;
uniform float p_lens, u_pulse;
uniform float u_time, u_phase;
uniform vec4 flow;
uniform float u_bass, u_mid, u_high, u_beat;
uniform float p_twist, p_size, p_fold;

void main() {
    vec2 p = (gl_FragCoord.xy - .5*u_resolution) / (u_resolution.y*p_size);
    float t = u_phase;
    float r = length(p);
    float a = atan(p.y,p.x+.000001) + .22*t + p_twist*(r-.28);
    float pulse = smoothstep(0.,.08,u_pulse)*(1.-smoothstep(.24,1.35,u_pulse));
    float frontRadius = .08+.55*u_pulse;
    float resonance = pulse*exp(-9.*abs(r-frontRadius));
    float px = 1.5/(u_resolution.y*p_size);
    vec3 col = vec3(.008,.009,.035) + vec3(.12,.036,.19)*exp(-6.*r);
    float lane = r-.30-.03*sin(5.*a-.47*t);
    vec3 bands = vec3(0.);
    float weights = 0.;
    float uncovered = 1.;
    // Fainter rippled arcs fan out into the negative space at wide zoom.
    float halo = lane-.19-.025*sin(8.*a-t);
    float crest = .5+.5*cos(48.*halo);
    col += vec3(.19,.48,.82)*smoothstep(.12,.21,lane)*(1.-smoothstep(.35,.95,p_size))
         * exp(-1.6*abs(halo))*pow(crest,22.)*pow(.5+.5*cos(12.*a+9.*halo+t),3.);
    col += pulse*vec3(.43,.82,1.)*exp(-abs(r-frontRadius)*145.)*u_grade.y;
    float orbit = lane-.18-.012*sin(6.*a-.5*t);
    // Keep a quick musical sparkle on the orbit without moving the ribbons.
    float sparkle = dot(vec4(u_bass,u_mid,u_high,u_beat),vec4(.04,.05,.09,.06));
    col += vec3(.22,.62,.95)*exp(-abs(orbit)*420.)*
           pow(.5+.5*cos(9.*a+.47*u_time),8.)*(.39+flow.z+sparkle);
    for (int i=0;i<3;i++) {
        float k = float(i)*2.0943951;
        // Blend periodic shapes, avoiding a seam at the polar angle wrap.
        float b = 3.*a + k + .6*sin(.41*t);
        float petal = 6.*a-k-.42*t;
        float depth = mix(cos(b),cos(petal),u_layers.x);
        float bend = mix(sin(b),sin(petal),u_layers.x) + .27*sin(5.*a-k-.47*t);
        float center = .265+.065*resonance+.042*flow.x + (.105*p_fold+.009*flow.w)*bend;
        float roll = 2.*a-k+.64*t+.7*sin(b);
        float w = p_lens*(.012 + (.049+.018*flow.y)*abs(cos(roll)));
        float d = r-center;
        float v = d/w;
        float edge = abs(d)-w;
        vec3 tint = .52+.48*cos(vec3(.1,2.15,4.25)+k+.55*sin(b+t*.3)+v*.86);
        tint = mix(tint,vec3(.1,.95,1.),.18);
        float fresnel = pow(min(abs(v),1.),5.);
        float shine = exp(-24.*abs(v-.62*sin(roll+b)));
        float threads = pow(.5+.5*cos(v*36.+3.*b),6.);
        vec3 glass = tint*(.19+.49*fresnel+.29*threads+.1*depth)
                   + (.55+.6*flow.z)*shine*mix(tint,vec3(1.),.67);
        glass += (.46+flow.z)*exp(-abs(edge)*480.);
        col += tint*u_grade.y*(.25+.16*flow.w+.32*resonance)*exp(-32.*abs(edge));
        float echo = abs(edge)-.047-.024*sin(roll+t*.35);
        col += u_layers.y*u_grade.y*(tint.brg*.65*exp(-280.*abs(echo))
             + tint.gbr*.45*exp(-220.*abs(echo-.042)));
        // A hard nearest-depth switch slices through both ribbons when
        // their depths tie. Blend continuously and fade each rim separately.
        float mask = 1.-smoothstep(-px,px,edge);
        float weight = mask*exp2(2.5*depth);
        bands += glass*weight;
        weights += weight;
        uncovered *= 1.-mask;
        col += glass*mask*.29;
    }
    vec3 front = bands/max(weights,.00001);
    col = mix(col,front+.24*col,.85*(1.-uncovered));
    // Rotate around the neutral grey axis so whites stay neutral.
    vec3 axis = vec3(.57735027);
    float cs = cos(u_grade.x);
    col = col*cs + cross(axis,col)*sin(u_grade.x) + axis*dot(axis,col)*(1.-cs);
    gl_FragColor = vec4(max(col,vec3(0.)),1.);
}
