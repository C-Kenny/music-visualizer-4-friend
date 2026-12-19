#ifdef GL_ES
#extension GL_OES_standard_derivatives : enable
precision highp float;
#endif
uniform vec2 u_resolution, u_layers, u_grade;
uniform float u_time, u_phase, u_bass, u_high, u_mid, u_beat, u_pulse;
uniform float p_lens, p_tilt, p_altitude, p_relief;
uniform vec4 sky; // shower age, seed, moon age, camera sweep
uniform float shockAge;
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

// 24 lanes of 144 grains. Inverse orbital coordinates select the grain
// under this fragment, keeping the cost independent of particle count.
float grains(vec2 b, float r, float t, float px, float opening) {
    float lane = (r-.235)*92.;
    float row = floor(lane);
    float seed = hash(vec2(row,8.));
    float radius = .235+(row+.5)/92.;
    float theta = atan(b.y,b.x)-t*.16*pow(.35/radius,1.5);
    float slot = (theta/6.2831853+seed)*144.;
    vec2 id = vec2(row,mod(floor(slot),144.));
    float mass = hash(id);
    vec2 local = vec2((fract(lane)-.5)/92.,(fract(slot)-.18-.64*mass)*radius*.043633);
    vec2 delta = mat2(b.x,b.y,-b.y,b.x)*local/r;
    delta.y *= opening;
    float size = max(px*.8,.0013*mass);
    return smoothstep(.3,1.,mass)*exp(-dot(delta,delta)/(size*size));
}

// A shower fans out from one radiant. The head leads a fading ion trail.
vec3 meteors(vec2 p, float age, float seed) {
    vec3 light = vec3(0.);
    if (age<2.4) {
        float side = mod(seed,2.)*2.-1.;
        p.x *= side;
        for (int i=0; i<7; ++i) {
            float n = hash(vec2(float(i),seed));
            float a = age-.16*float(i);
            vec2 v = normalize(vec2(-1.,-.37-.32*n));
            vec2 head = vec2(.18+.83*n,.81-.21*n)+v*a*(.6+.44*n);
            vec2 rel = p-head;
            float along = dot(rel,v);
            float perp = abs(dot(rel,vec2(-v.y,v.x)));
            float fade = smoothstep(0.,.09,a)*(1.-smoothstep(.56,1.28,a));
            light += fade*(vec3(.55,.82,1.)*exp(-perp*590.-abs(along)*10.)*step(along,0.)
                         + vec3(1.,.86,.56)*exp(-length(rel)*205.)*2.);
        }
    }
    return light;
}

// Split obsidian needles, suspended in the mist. Facets face the central light.
vec3 needle(vec3 col, vec2 p, float size, float px, float energy) {
    p /= size;
    float w = px/size;
    float y = p.y;
    float x = p.x+.058*y;
    float bevel = max(abs(x)*.83+y-.82,abs(x)*2.9-y-.92);
    float side = abs(x)-.15+.045*abs(y);
    float edge = max(bevel,side);
    float seam = abs(y+.46*abs(x)-.16);
    float cut = max(edge,.022-seam);
    vec3 gold = vec3(1.,.54,.21);
    vec3 stone = mix(vec3(.025,.018,.049),vec3(.124,.072,.124),step(x,-.052));
    stone *= .67+.44*haze(vec2(x*77.,y*3.));
    stone += gold*(.25+energy)*exp(-abs(edge)*80.)*step(x,0.);
    stone += gold*energy*exp(-seam*15.);
    col = mix(col,stone,1.-smoothstep(-w,w,cut));
    float rune = abs(abs(x)+.34*abs(y+.12)-.052);
    col += gold*energy*(exp(-rune*175.)+exp(-abs(x)*170.)*smoothstep(.18,.56,-y)
                       * (1.-smoothstep(.62,.7,-y)));
    col += gold*exp(-max(edge,0.)*16.-seam*29.)*energy;
    return col;
}

void main() {
    vec2 uv = (gl_FragCoord.xy-.5*u_resolution)/u_resolution.y;
    float t = u_phase;
    float sweep = sky.w;
    float travel = (.068+.23*sweep)*sin(t*.167);
    float zoom = p_lens*(1.+(.036+.11*sweep)*sin(.24*t));
    vec2 p = uv/zoom + vec2(0,.277+(.018+.048*sweep)*sin(.19*t));
    float px = 1./(u_resolution.y*zoom);
    float depth = max(0.,-p.y);
    float grain = hash(gl_FragCoord.xy + floor(mod(u_time,64.)*8.));
    float wave = 0.;
    if (depth>0.) {
        // Intersect two crossing wave trains in perspective. Keep the
        // shoreline fixed while nearer reflections break up in the wind.
        vec2 lake = vec2(p.x,1.)/(depth+.055);
        wave = .21*sin(dot(lake,vec2(2.,3.))+t*1.9)
             + .14*sin(dot(lake,vec2(-3.3,4.8))-t*2.8)
             + .65*(haze(vec2(p.x*34.,depth*330.-t*2.))-.5)
             + .36*(haze(vec2(p.x*99.,depth*570.+t*3.))-.5);
        p.y = depth*(1.+wave*.48);
        p.x += wave*.16*depth;
    }
    vec2 centre = vec2(-travel*.45,p_altitude);
    vec2 q = p-centre;
    float age = min(u_pulse,shockAge);
    float front = length(q)-.16-age*.53;
    float wavePower = smoothstep(0.,.09,age)*(1.-smoothstep(.58,1.95,age));
    float lens = exp(-abs(front)*36.)*wavePower;
    p += q*lens*.075;
    q = p-centre;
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
    vec2 bent = p-q*(.018+.006*u_bass)/max(.026,r*r);
    bent.x += travel*.16;
    col += (starfield(bent*55.)+starfield(bent*119.)*.6)*smoothstep(.12,.45,p.y);
    col += meteors(p,sky.x,sky.y);
    // Twin satellites cross once in a long passage, or on the player's cue.
    if (sky.z<20.) {
        for (int i=0; i<2; ++i) {
            float f = float(i);
            // Start just outside the current view, even on an ultrawide.
            float span = .5*u_resolution.x/(u_resolution.y*zoom)+.12;
            vec2 moon = p-vec2((sky.z-8.)*span*.125-.23*f,.57+.055*sin(sky.z*.55)-f*.086);
            float mr = .064-.038*f;
            float md = length(moon)-mr;
            float sunward = max(0.,dot(-moon,q/max(r,.001))/mr);
            col = mix(night*.63,col,smoothstep(-px,px,md));
            col += vec3(.62,.84,1.)*(.14+sunward)*exp(-abs(md)*130.);
        }
    }
    // Sample turbulence on a circle to keep the corona seamless at the poles.
    vec2 ray = q/max(r,.0001);
    float jet = haze(ray*12.+t*.28)+.4*haze(ray*58.-t*.52)+.15*haze(ray*178.+t);
    float glow = (.72+.65*u_bass+.35*u_beat)*u_grade.y;
    col += glow*(fire*exp(-abs(d)*(23.-10.*jet))*(.42+jet)
                +honey*exp(-abs(d)*135.)*1.4);
    col = mix(night*.28 + vec3(.14,.026,.07)*exp(27.*min(d,0.)),col,smoothstep(-px,px,d));
    col += honey*glow*exp(-abs(d)*410.)*1.8;

    // Inclined dust disc. The far half passes behind the occulting body.
    float tilt = p_tilt+.07*sin(.22*t);
    vec2 b = mat2(cos(tilt),-sin(tilt),sin(tilt),cos(tilt))*q;
    float opening = mix(.23+.05*sin(t*.19),.052,u_layers.x);
    b.y /= opening;
    float orbit = length(b);
    float footprint = fwidth(orbit);
    if (orbit>.21 && orbit<.56 && (b.y<0. || d>0.)) {
        float dust = haze(vec2(orbit*104.,t*.18));
        dust = mix(dust,.53,smoothstep(.005,.025,footprint));
        float streak = haze(b*12.+t*.4);
        float belt = smoothstep(.24,.31,orbit)*(1.-smoothstep(.34,.48,orbit));
        belt *= (.23+dust*dust)*(.27+streak);
        belt += .76*exp(-540.*abs(orbit-.257))+.49*exp(-490.*abs(orbit-.469));
        if (orbit>.235 && orbit<.495) {
            col += honey*grains(b,orbit,t,px,opening)*(.48+u_high)*glow;
        }
        col += mix(fire,honey,dust)*belt*glow*(1.+u_mid);
    }
    col += (honey*exp(-abs(front)*200.)+fire*.42)*lens;
    float bank = abs(p.x+travel*.65);
    float energy = .64+.42*u_beat+.42*u_mid;
    if (bank>.32 && bank<.91) {
        float anchor = .59+.036*sign(p.x);
        float lift = .385+.025*sin(t*.66+sign(p.x)*2.);
        col = needle(col,vec2(bank-anchor,p.y-lift),.196,px,energy);
        col = needle(col,vec2(bank-anchor-.116,p.y-lift+.075),.106,px,energy);
        col = needle(col,vec2(bank-anchor+.086,p.y-lift+.051),.059,px,energy);
    }
    // Offset the spectra with the parallax of their ridges.
    for (int j=3; j>=0; j--) {
        float layer = float(j);
        float x = p.x + (travel*1.6+t*.012)/(1.+layer)+layer*17.;
        float band = 46.99*abs(2.*fract(x*.53)-1.);
        int k = j*48+int(band);
        float note = mix(ridge[k],ridge[k+1],smoothstep(0.,1.,fract(band)));
        float h = .014+.029*layer + (.095+.19*abs(p.x))*(crag(x*6.)-.39)
                + .14*pow(abs(p.x),1.6)+.090*note*p_relief;
        float edge = h-p.y;
        float fog = haze(vec2(x*7.+t*.11,p.y*27.+layer));
        float veil = exp(-abs(edge+.02)*24.)*(.17+.53*fog*fog);
        col = mix(col,vec3(.64,.39,.54)+fire*.28*exp(-abs(q.x)*5.),veil);
        vec3 rock = mix(vec3(.013,.012,.05),vec3(.41,.13,.25),layer*.3);
        rock += fire*(.18+.15*layer)*exp(-abs(p.x)*3.)*exp(-abs(edge)*18.);
        rock += honey*exp(-abs(edge)*180.)*(.15+note*.45);
        col = mix(col,rock,smoothstep(-px,px,edge));
    }
    if (depth>0.) {
        float fresnel = .54+.42*exp(-depth*10.);
        col *= vec3(.85,.8,.99)*fresnel*(1.+.6*wave);
        col += vec3(.15,.18,.31)*exp(-depth*120.)*(.35+mist);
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
