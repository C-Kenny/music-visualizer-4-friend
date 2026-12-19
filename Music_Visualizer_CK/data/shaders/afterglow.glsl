#ifdef GL_ES
#extension GL_OES_standard_derivatives : enable
precision highp float;
#endif
uniform vec2 u_resolution, u_layers, u_grade;
uniform float u_time, u_phase, u_bass, u_high, u_mid, u_beat, u_pulse;
uniform float p_lens, p_tilt, p_altitude, p_relief;
uniform float ridge[192];

float hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float haze(vec2 p) {
    vec2 a = floor(p), b = fract(p);
    b *= b*(3.-2.*b);
    return mix(mix(hash(a),hash(a+vec2(1,0)),b.x),
               mix(hash(a+vec2(0,1)),hash(a+1.),b.x),b.y);
}
float crag(float x) {
    vec2 p = vec2(x,3.);
    return .52*haze(p)+.26*haze(p*2.3)+.13*haze(p*5.7)
         + .065*haze(p*14.)+.032*haze(p*35.);
}
float starfield(vec2 p) {
    vec2 cell = floor(p);
    float id = hash(cell);
    vec2 d = abs(fract(p)-.16-.68*vec2(hash(cell+4.),hash(cell+9.)));
    float light = exp(-48.*length(d)) + .23*exp(-90.*min(d.x,d.y)-11.*max(d.x,d.y));
    return light*smoothstep(.76,1.,id)*(.8+.45*sin(45.*id+u_phase*2.)+u_high);
}
void main() {
    vec2 uv = (gl_FragCoord.xy-.5*u_resolution)/u_resolution.y;
    vec2 p = uv/p_lens + vec2(0,.195);
    float px = 1./(u_resolution.y*p_lens);
    float t = u_phase;
    float depth = max(0.,-p.y);
    float grain = hash(gl_FragCoord.xy + floor(mod(u_time,64.)*8.));
    // Reflect the entire landscape. Long ripples break into short glints nearby.
    float wave = haze(vec2(p.x*24.,depth*255.-t*2.))
               + .5*haze(vec2(p.x*88.,depth*540.+t*4.))-.75;
    if (p.y<0.) {
        p.y = abs(depth + wave*(.014+.36*depth));
        p.x += wave*(.01+.10*depth);
    }
    vec2 q = p-vec2(.055*sin(t*.15),p_altitude);
    float r = length(q);
    float radius = .164+.013*u_bass;
    float d = r-radius;
    vec3 fire = vec3(1.,.37,.13);
    vec3 honey = vec3(1.,.79,.45);
    vec3 night = vec3(.017,.022,.075);
    vec3 col = night+vec3(.24,.085,.27)*exp(-3.8*p.y);
    float mist = haze(p*vec2(5.,10.)+t*.036)+.45*haze(p*vec2(13.,33.)-t*.06);
    col += vec3(.13,.19,.43)*mist*mist*exp(-3.*abs(p.y-.34));
    col += fire*exp(-6.*p.y)*(.6+mist*.7);
    col += (starfield(p*55.)+starfield(p*119.)*.6)*smoothstep(.12,.45,p.y);
    // Sample turbulence on a circle to keep the corona seamless at the poles.
    vec2 ray = q/max(r,.0001);
    float jet = haze(ray*12.+t*.28)+.4*haze(ray*58.-t*.52)+.15*haze(ray*178.+t);
    float glow = (.72+.65*u_bass+.35*u_beat)*u_grade.y;
    col += glow*(fire*exp(-abs(d)*(23.-10.*jet))*(.42+jet)
                +honey*exp(-abs(d)*135.)*1.4);
    col = mix(night*.28 + vec3(.14,.026,.07)*exp(27.*min(d,0.)),col,smoothstep(-px,px,d));
    col += honey*glow*exp(-abs(d)*410.)*1.8;
    col += fire*exp(-abs(d-u_pulse*.38)*92.)*max(0.,1.-u_pulse*.6);
    // Inclined dust disc. The far half passes behind the occulting body.
    float tilt = p_tilt+.07*sin(.22*t);
    vec2 b = mat2(cos(tilt),-sin(tilt),sin(tilt),cos(tilt))*q;
    b.y /= mix(.23+.05*sin(t*.19),.052,u_layers.x);
    float orbit = length(b);
    float footprint = fwidth(orbit);
    if (orbit>.21 && orbit<.56 && (b.y<0. || d>0.)) {
        float dust = haze(vec2(orbit*104.,t*.18));
        dust = mix(dust,.53,smoothstep(.005,.025,footprint));
        float streak = haze(b*12.+t*.4);
        float belt = smoothstep(.24,.31,orbit)*(1.-smoothstep(.34,.48,orbit));
        belt *= (.23+dust*dust)*(.27+streak);
        belt += .76*exp(-540.*abs(orbit-.257))+.49*exp(-490.*abs(orbit-.469));
        col += mix(fire,honey,dust)*belt*glow*(1.+u_mid);
    }
    // Offset the spectra with the parallax of their ridges.
    for (int j=3; j>=0; j--) {
        float layer = float(j);
        float x = p.x + t*.018/(1.+layer)+layer*17.;
        float band = 46.99*abs(2.*fract(x*.53)-1.);
        int k = j*48+int(band);
        float note = mix(ridge[k],ridge[k+1],smoothstep(0.,1.,fract(band)));
        float h = .014+.029*layer + (.095+.19*abs(p.x))*(crag(x*6.)-.39)
                + .14*pow(abs(p.x),1.6)+.090*note*p_relief;
        float edge = h-p.y;
        vec3 rock = mix(vec3(.013,.012,.05),vec3(.41,.13,.25),layer*.3);
        rock += fire*(.18+.15*layer)*exp(-abs(p.x)*3.)*exp(-abs(edge)*18.);
        rock += honey*exp(-abs(edge)*180.)*(.15+note*.45);
        col = mix(col,rock,smoothstep(-px,px,edge));
    }
    if (depth>0.) {
        col *= vec3(.73,.69,.89)*(.81+.55*wave);
        col += fire*.34*u_beat*exp(-110.*abs(depth-.30*(1.-u_beat)+wave*.019));
        col += honey*glow*smoothstep(.32,.73,wave)*exp(-abs(q.x)*8.);
        col += vec3(.025,.046,.095);
    }
    vec3 axis = vec3(.57735027);
    float angle = u_grade.x+u_layers.y*3.2;
    col = col*cos(angle)+cross(axis,col)*sin(angle)+axis*dot(axis,col)*(1.-cos(angle));
    col *= 1.-.39*smoothstep(.4,1.13,length(uv));
    gl_FragColor = vec4(max(vec3(0.),col+.026*(grain-.5)),1.);
}
