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

uniform vec4 journey; // seconds along 20-unit route, world, eye reveal, scene time
uniform vec4 helm; // steering, charge, discharge
uniform vec4 encounter; // species, age, beacon age, level

float windowAt(float x,float a,float b,float feather){
    return smoothstep(a,a+feather,x)*(1.-smoothstep(b-feather,b,x));
}
mat2 spin(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
float halo(float x,float k){return exp(-abs(x)*k);}

// Back-project into successive slices of a twisting debris field.
// Individual rocks expand, pass the camera and fall behind it.
vec3 crossing(vec2 uv,float t) {
    vec2 p=uv-helm.xy*.18-vec2(.085*sin(t*1.4),.052*cos(t*1.9));
    float r=max(.001,length(p));
    float a=atan(p.y,p.x);
    vec3 blue=vec3(.12,.58,1.);
    vec3 gold=vec3(1.,.39,.08);
    float spiral=sin(3.*a+9.*log(r)+t*5.);
    vec2 ray=spin(log(r)*1.9+t)*p/r;
    float gas=haze(ray*6.+log(r)*5.+t*4.)+.36*haze(ray*37.+log(r)*17.);
    vec3 c=mix(blue,gold,.5+.5*spiral)*gas*gas*(.38+.43*u_bass);
    for(int i=0;i<7;i++){
        float z=float(i)+.17-fract(t*2.);
        if(z<.08) continue;
        float id=floor(t*2.)+float(i);
        vec2 plane=spin(id*2.4+t*.23)*p*z*4.;
        vec2 cell=floor(plane);
        vec2 point=fract(plane)-.18-.64*vec2(hash(cell+id),hash(cell-id));
        vec2 axis=plane/max(length(plane),.001);
        float dist=length(vec2(dot(point,axis)*.26,dot(point,vec2(-axis.y,axis.x))));
        float fade=windowAt(z,.08,6.2,.64);
        c+=mix(blue,gold,hash(cell))*halo(dist,80.)*fade*1.8;
        if(hash(cell+id)>.86){
            float rock=length(point)-.092-.028*haze(point*25.);
            c=mix(c,vec3(.02,.011,.04)+gold*halo(rock,90.)*(.5-dot(axis,point)*4.),
                  fade*(1.-smoothstep(-.01,.01,rock)));
        }
    }
    float hole=.068+.015*u_beat;
    c+=gold*halo(r-hole,105.)+blue*.4*halo(r-hole,35.);
    return c*smoothstep(hole-.012,hole,r);
}

// Radial muscle fibres and a vertical pupil underneath two moving lids.
vec3 watcher(vec2 uv,float t){
    vec2 p=uv;
    float openEye=windowAt(t,12.85,16.5,.64)*(1.-windowAt(t,15.,15.46,.19));
    float lid=openEye*(.36-.58*p.x*p.x)-abs(p.y+.016*sin(4.*p.x));
    p.x+=.07*sin((t-13.)*2.);
    float r=max(length(p),.001);
    vec2 n=p/r;
    float fibre=haze(n*61.+r*12.)+.47*haze(n*173.-r*8.);
    vec3 c=mix(vec3(.02,.46,.5),vec3(1.,.45,.095),smoothstep(.04,.36,r));
    c*=fibre*fibre*(.65+.35*sin(32.*r+fibre));
    c+=vec3(.95,.51,.15)*halo(r-.32,130.);
    c*=1.-smoothstep(.31,.43,r);
    float pupil=length(p*vec2(3.7,1.))-.235-.024*u_bass;
    c*=smoothstep(-.01,.003,pupil);
    c+=vec3(.22,.93,1.)*halo(pupil,68.);
    c+=vec3(.84,.96,1.)*halo(length(p-vec2(-.105,.129)),34.);
    c+=vec3(.85,.43,.24)*halo(lid,82.);
    return c*smoothstep(-.003,.004,lid)*smoothstep(.01,.14,openEye);
}

// Spray follows the impact point while two shallow rings expand away from it.
vec3 splash(vec2 p,float age,float strength,float px){
    if(age<=0. || age>1.75) return vec3(0.);
    float d=length(p*vec2(1.,3.8));
    float ring=halo(d-.18*sqrt(age),380.)+.46*halo(d-.14*sqrt(age),310.);
    float foam=ring*(1.-smoothstep(.12,1.75,age))*.52;
    if(age<.72 && abs(p.x)<.18 && p.y>-.016){
        float spray=0.;
        for(int i=0;i<26;i++){
            float f=float(i);
            vec2 speed=vec2(hash(vec2(f,4.))-.5,hash(vec2(8.,f))*.36+.22);
            vec2 at=age*vec2(speed.x*.66,speed.y*strength-1.02*age);
            spray+=halo(length((p-at)*vec2(1.,.58)),1./max(.0014,px))*
                   smoothstep(-.004,.008,at.y);
        }
        // Air entrained under the disc makes a white plume at impact.
        vec2 mist=vec2(p.x,p.y-age*.23);
        float plume=length(mist*vec2(.84,1.));
        float flecks=haze(mist*79.)+.47*haze(mist*261.);
        foam+=windowAt(age,0.,.68,.16)*smoothstep(.27,1.25,flecks)
              *halo(plume,24.)*smoothstep(-.012,.003,p.y)*1.7;
        foam+=spray+.67*halo(p.y,105.)*halo(p.x,11.)*(1.-smoothstep(.02,.54,age));
    }
    return vec3(.52,.81,1.)*foam*strength;
}

vec3 breach(vec3 col, vec2 p, float age, float wave, float px){
    // Rear view. The ray recedes as it launches, taking the broad back
    // clear first. The tail follows the pitching body with a delay.
    float t=age-8.5;
    if(t < -1.18 || t>2.45) return col;
    float air=t/.69;
    float height=.177*(1.-air*air);
    vec2 q=p-vec2(.11*t,-.111+.036*t);
    float water=smoothstep(-px,px,q.y+.006*wave);
    float shadow=length(vec2(q.x*.45,q.y+.012*wave));
    col*=1.-.48*halo(shadow,32.)*(1.-water);
    if(abs(t)<.97 && abs(q.x)<.23){
        float pitch=atan(-.512*air,.21);
        float roll=.095+.16*sin(3.*t+.12);
        vec2 local=spin(roll)*(q-vec2(0,height))/(1.-t*.20);
        float span=clamp(abs(local.x)/.133,0.,1.);
        float flex=.038+.036*cos(4.3*t+span*1.2);
        float arc=-flex*span*span*(2.3-1.3*span);
        float chord=local.y-arc;
        float thickness=(.011+.038*abs(sin(pitch+.19)))*exp(-span*span*9.)
                       +.012*(1.-span*span);
        float edge=max(abs(local.x)-.133,abs(chord)-thickness);
        float tip=max(abs(local.x)-.009,abs(chord+thickness)-.016+abs(local.x)*1.6);
        edge=min(edge,tip);
        float whip=smoothstep(-.15,.65,t);
        vec2 end=vec2(-.012-.077*whip,mix(-.094,.092,whip));
        vec2 root=vec2(0,-thickness*.83);
        float f=clamp(dot(local-root,end)/dot(end,end),0.,1.);
        vec2 bend=vec2(-end.y,end.x)*(.30*sin(f*3.14159));
        float tail=length(local-root-end*f-bend)-.0018+.0013*f;
        vec3 skin=vec3(.009,.02,.035)+vec3(.026,.067,.081)*(1.-span);
        float glint=halo(chord-thickness*.62,205.)*(.44+.56*haze(local*330.));
        skin+=vec3(.78,.68,.54)*glint+vec3(.21,.4,.46)*halo(edge,634.);
        skin+=vec3(.28,.44,.55)*halo(span-.24,16.)*halo(chord,59.);
        col=mix(col,skin,water*(1.-smoothstep(-px*.6,px*.65,edge)));
        col=mix(col,vec3(.016,.033,.043),water*(1.-smoothstep(-px*.45,px*.65,tail)));
    }
    col+=splash(p-vec2(-.076,-.136),t+.78,.93,px);
    col+=splash(p-vec2(.076,-.086),t-.57,1.18,px);
    return col;
}

// Fractures cut through a layer of clear ice. Use projected coordinates
// so distant cracks compress towards the shore. Frost gathers at their edges.
vec3 frozenLake(vec3 reflection,vec2 lake,float depth,float px){
    vec2 sheet=vec2(lake.x,1.)/(depth+.21);
    float sediment=haze(sheet*4.)+.41*haze(sheet*15.)+.14*haze(sheet*54.);
    float frost=smoothstep(.61,1.35,sediment)*(.33+.67*smoothstep(.1,.78,abs(lake.x)));
    float scuff=haze(sheet*vec2(14.,131.));
    float rim=exp(-depth*67.);
    vec3 ice=mix(vec3(.022,.086,.16),vec3(.31,.59,.71),frost*.66+.12*scuff);
    vec3 col=mix(ice,reflection,clamp(.69+.24*rim-frost*.53-depth*.96,.16,.82));
    col+=vec3(.43,.73,.92)*rim*(.4+.6*scuff);
    float shards=0.;
    for(int i=0;i<5;i++){
        float f=float(i);
        float x=sheet.x+(mod(f,2.)-.5)*(1.12+f*.77);
        float y=sheet.y-2.63-.25*sin(f*17.);
        float run=x+.16*y;
        float seam=y+(.57-.23*f)*run+.27*abs(run-.22)-.33*abs(run+.31);
        seam+=.016*(haze(sheet*15.)-.5);
        float fork=seam+.65*(run-.055);
        float fade=windowAt(run,-.93,.78,.35);
        float edge=min(abs(seam),max(abs(fork),abs(run-.29)-.235));
        float width=max(.003,px*5.);
        shards+=fade*(.36*halo(edge,1./width)+.09*halo(edge,32.));
    }
    return col+vec3(.56,.84,1.)*shards*smoothstep(.02,.11,depth);
}

// Surface wakes stay in lake space. The submerged bodies follow wave refraction.
vec3 wildlife(vec3 col,vec2 p,float wave,float px) {
    float age=encounter.y;
    int kind=int(encounter.x);
    vec3 aqua=vec3(.12,.87,1.);
    float t=journey.w;
    if(p.y<0.){
        vec2 shoal=p*vec2(31.,81.);
        shoal.x+=t*.94;
        shoal.y+=.55*sin(shoal.x*.49+t)+wave;
        float seed=hash(floor(shoal));
        float fish=length((fract(shoal)-.5)*vec2(.44,1.));
        col+=aqua*halo(fish,16.)*smoothstep(.84,.99,seed)*(.9-.68*encounter.w);
    }
    if(p.y<0. && encounter.w<.55){
        // Ruins just beneath the surface. Quiet passages reveal their outlines.
        vec2 town=vec2(p.x+.014*wave,p.y+.012*wave);
        float pillar=abs(fract(town.x*15.)-.5);
        float roof=-.086-.062*hash(vec2(floor(town.x*15.),2.));
        float line=max(pillar-.13,(town.y-roof)*8.);
        col+=aqua*halo(line,24.)*(.55-encounter.w)*smoothstep(.33,.64,abs(p.x))*.55;
    }
    if(age>17.)return col;
    float life=windowAt(age,0.,17.,1.4);
    vec2 q=p-vec2((age-8.5)*.163,-.113+.028*sin(age*.84));
    if(kind==0 || kind==5){
        // Show the Leviathan through displaced reflections, without a giant fin.
        float roll=sin(age*4.2);
        float behind=max(0.,-q.x);
        float wake=abs(q.y+.004*wave)-behind*.115;
        float ripple=halo(wake,720.)+.45*halo(wake+.009,510.);
        col+=vec3(.42,.61,.71)*life*ripple*exp(-behind*11.)*step(q.x,0.)*.51;
        if(kind==5){
            vec2 deep=q+vec2(.055,.016+.014*wave+.019*sin(q.x*12.+age*2.));
            float body=length(deep*vec2(.17,1.));
            float submerged=life*smoothstep(.0,.045,-p.y);
            col=mix(col,vec3(.002,.01,.023),submerged*(.62+.25*wave)*(1.-smoothstep(.018,.075,body)));
            col+=aqua*halo(length(deep-vec2(.18,.002)),94.)*submerged;
            col+=aqua*.35*submerged*halo(sin(deep.x*124.+deep.y*9.),4.)
                *windowAt(deep.x,-.09,.09,.028)*windowAt(deep.y,-.025,.012,.014);
        }else{
            float body=length(vec2((q.x+.012)*.23,q.y+.008+.006*wave));
            col*=1.-life*.36*(1.-smoothstep(.001,.018,body));
            // The curved leading edge sweeps aft to a rounded tip. The
            // trailing edge is concave and dips below the moving waterline.
            float h=q.y+.002*wave;
            float u=clamp((h+.004+.003*roll)/.026,0.,1.);
            float front=.015-.024*pow(u,1.7);
            float back=-.013+.004*u+.005*sin(3.14159*u);
            float fin=max(-h,max(h-.022+.003*roll,max(q.x-front,back-q.x)));
            float th=h-.004*sin(age*6.);
            float tail=max(-th,max(th-.006-.003*roll,abs(q.x+.066+th*.66)-.004+th*.41));
            float edge=min(fin,tail);
            vec3 skin=vec3(.023,.032,.051)+vec3(.15,.18,.22)*halo(q.x-front,1180.);
            col=mix(col,skin,life*(1.-smoothstep(-px*.45,px*.65,edge)));
            col+=vec3(.53,.63,.72)*halo(h,780.)*halo(q.x,63.)*life*.64;
        }
    }else if(kind==1){
        col=breach(col,p,age,wave,px);
    }else if(kind==4){
        float jump=windowAt(age,5.,11.,2.9);
        q.y-=jump*.35-.013*wave;
        q=spin(.42*cos(age*1.2))*q;
        float edge;
        // Taper the tail stock, arc the spine and split the flukes.
        q.y-=.014*cos(q.x*19.+age);
        float girth=.035+.022*smoothstep(-.11,.07,q.x);
        edge=length(vec2(q.x*.29,q.y))-girth;
        float flukes=abs(q.x+.132+.52*abs(q.y))-.022+.29*abs(q.y);
        float flipper=length(spin(.69)*(q-vec2(.012,-.047))*vec2(1.,.28))-.016;
        edge=min(edge,min(flukes,flipper));
        vec3 hide=vec3(.017,.086,.15)+aqua*halo(edge,194.)*.57;
        hide+=aqua*.21*halo(sin(q.y*315.+q.x*18.),2.)*smoothstep(.0,.04,-q.y);
        col=mix(col,hide,life*(1.-smoothstep(0.,px,edge)));
        col+=aqua*life*halo(length(q-vec2(.124,.003)),228.);
        col+=aqua*.62*life*halo(p.y+.088+.012*wave,110.)*halo(q.x,9.)*sin(jump*3.14);
    }else if(kind==2 || kind==6){
        q.y-=.62+.092*sin(age*1.21);
        if(kind==6){
            q=spin(age)*q;
            float suit=min(length(q)-.018,length((q+vec2(0,.038))*vec2(1.,.62))-.015);
            suit=min(suit,length(vec2(abs(q.x)-.024,q.y+.023+.53*abs(q.x))*.85)-.009);
            suit=min(suit,length(vec2(abs(q.x)-.011,(q.y+.066)*.48))-.007);
            col=mix(col,vec3(.92,.93,.99),life*(1.-smoothstep(0.,px,suit)));
            col=mix(col,vec3(.83,.36,.06),life*(1.-smoothstep(.011,.014,length(q))));
        }else{
            float hull=min(length(q*vec2(.18,1.))-.013,length(q*vec2(.65,1.))-.023);
            col=mix(col,vec3(.05,.06,.12),life*(1.-smoothstep(0.,px,hull)));
            col+=aqua*life*halo(q.y+.004,410.)*halo(q.x,17.)*(1.+.53*sin(q.x*410.+age*8.));
            col+=aqua*life*.2*windowAt(q.y,-.42,-.014,.04)*step(abs(q.x),-.21*q.y);
        }
    }else if(kind==3){
        q.y+=.048;
        float mast=abs(q.x-.015);
        float boat=max(abs(q.y)-.009,abs(q.x)-.045-.54*q.y);
        float sail=max(-q.y,max(q.y-.067,mast+.38*q.y-.027));
        col=mix(col,vec3(.022,.017,.043),life*(1.-smoothstep(0.,px,min(boat,sail))));
        col+=vec3(1.,.6,.19)*life*halo(length(q-vec2(-.02,.018)),204.);
    }else if(kind==7){
        // A weaver's shuttle leaves threads between the monuments.
        q.y-=.455;
        for(int i=0;i<5;i++){
            float offset=float(i)*.007;
            col+=life*mix(aqua,vec3(1.,.27,.56),float(i)*.25)*halo(q.y-offset-.009*sin(q.x*40.+t),840.)*windowAt(q.x,-.54,0.,.04);
        }
        col+=aqua*life*halo(length((q-vec2(0,.014))*vec2(.22,1.)),100.)*2.;
    }else{
        for(int i=0;i<5;i++){
            float f=float(i);
            float y=p.y+.14;
            float x=p.x-.21*(f-2.)-.05*sin(13.*y+f+age);
            float limb=abs(x)-.027+.079*y;
            col=mix(col,vec3(.02,.035,.082)+aqua*halo(limb,290.)*.35,
                life*windowAt(y,0.,.22+.075*sin(f+age),.025)*(1.-smoothstep(0.,px,limb)));
        }
    }
    return col;
}

void main() {
    vec2 uv = (gl_FragCoord.xy-.5*u_resolution)/u_resolution.y;
    float clock = journey.x;
    int world = int(journey.y);
    float pull = smoothstep(1.8,6.25,clock)*(1.-smoothstep(16.65,20.,clock));
    float falling = windowAt(clock,4.,18.,3.);
    float awake = windowAt(encounter.z,0.,9.,1.4);
    float t = u_phase;
    float sweep = sky.w;
    float travel = (.068+.23*sweep)*sin(t*.167);
    float zoom = p_lens*(1.+(.036+.11*sweep)*sin(.24*t));
    vec2 p = uv/zoom + vec2(0,.277+(.018+.048*sweep)*sin(.19*t));
    vec2 lakePoint=p;
    vec2 focus=vec2(-travel*.45,p_altitude);
    vec2 drag=spin(falling*(1.15*pull+.12*sin(clock*2.)))*uv;
    drag+=helm.xy*.22;
    p=mix(p,focus+drag*.082,pull);
    float px = 1./(u_resolution.y*zoom);
    float depth = max(0.,-p.y);
    float grain = hash(gl_FragCoord.xy + floor(mod(u_time,64.)*8.));
    float wave = 0.;
    if (depth>0. && world==1) {
        // Unlike liquid water the frozen reflection has no travelling ripples.
        p.y=depth*1.54+.002*(haze(p*vec2(41.,87.))-.5);
    }else if (depth>0.) {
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
    wavePower *= 1.+helm.w*1.6;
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
    float glow = helm.z*.56 + (.72+.65*u_bass+.35*u_beat)*u_grade.y;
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
    if (awake>0.) {
        // A gate and a fleet travel between the two illuminated pylons.
        vec2 gate=vec2((bank-.59)*2.2,p.y-.387);
        col+=vec3(.17,.82,1.)*awake*halo(length(gate)-.203,199.);
        for(int ship=0;ship<4;ship++){
            float id=float(ship);
            float f=fract(encounter.z*.18+id*.068);
            vec2 craft=p-vec2(mix(-.55,.55,f),.39-.24*sin(f*3.14159)+id*.007);
            col+=honey*awake*halo(length(craft),214.);
            col+=vec3(.19,.64,1.)*awake*halo(craft.y,640.)*windowAt(craft.x,-.085,0.,.009);
        }
        float y=.385+.025*sin(t*.66+sign(p.x)*2.)+.03;
        float beam=abs(p.y-y*(bank/.59)-centre.y*(1.-bank/.59));
        col+=honey*awake*step(bank,.59)*smoothstep(.17,.22,r)*(.93*halo(beam,480.)+.24*halo(beam,85.));
        float lift=fract(p.y*3.-journey.w*.6)*smoothstep(.17,.27,r);
        col+=vec3(.22,.74,1.)*awake*halo(fract(p.x*57.)-.5,12.)*lift*lift*exp(-abs(p.x)*5.);
    }
    float energy = awake*1.45+ .64+.42*u_beat+.42*u_mid;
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
        if(world==1) h+=.035*crag(x*17.);
        if(world==4) h+=.027*abs(sin(x*98.));
        float edge = h-p.y;
        float fog = haze(vec2(x*7.+t*.11,p.y*27.+layer));
        float veil = exp(-abs(edge+.02)*24.)*(.17+.53*fog*fog);
        col = mix(col,vec3(.64,.39,.54)+fire*.28*exp(-abs(q.x)*5.),veil);
        vec3 rock = mix(vec3(.013,.012,.05),vec3(.41,.13,.25),layer*.3);
        rock += fire*(.18+.15*layer)*exp(-abs(p.x)*3.)*exp(-abs(edge)*18.);
        rock += honey*exp(-abs(edge)*180.)*(.15+note*.45);
        vec2 town=vec2(x*195.,p.y*244.);
        float light=smoothstep(.869,.98,hash(floor(town)));
        rock+=honey*light*windowAt(edge,.008,.076,.012)*smoothstep(.25,.48,abs(p.x))
             *halo(length(fract(town)-.5),5.)*(.5+encounter.w);
        if(world==1){
            float snow=smoothstep(.26,.79,fog+.24*haze(vec2(x*130.,p.y*57.)));
            rock=mix(rock,vec3(.84,.63,.56),snow*exp(-abs(edge)*39.));
        }
        if(world==2) rock+=fire*halo(sin(x*39.+haze(p*17.)*3.),14.)*1.5;
        if(world==4) rock+=vec3(.05,.83,.31)*halo(edge,67.)*fog;
        if(world==5) rock*=.3;
        col = mix(col,rock,smoothstep(-px,px,edge));
    }
    if (depth>0. && world!=1) {
        float fresnel = .54+.42*exp(-depth*10.);
        col *= vec3(.85,.8,.99)*fresnel*(1.+.6*wave);
        col += vec3(.15,.18,.31)*exp(-depth*120.)*(.35+mist);
        col += fire*.34*u_beat*exp(-110.*abs(depth-.30*(1.-u_beat)+wave*.019));
        col += honey*glow*smoothstep(.32,.73,wave)*exp(-abs(q.x)*8.);
        col += vec3(.025,.046,.095);
    }
    if(world==1){
        col=col.bgr*vec3(.91,1.34,1.14);
        if(depth>0.) col=frozenLake(col,lakePoint,depth,px);
    }else if(world==2){
        col=col*vec3(1.4,.53,.23);
        if(depth>0.) col+=fire*pow(.5+.5*sin(wave*8.+depth*113.),4.);
    }else if(world==3){
        col=col.bgr*vec3(.22,.89,.88)+vec3(.02,.15,.24);
        col+=vec3(.07,.48,.58)*pow(haze(p*vec2(11.,1.)+t*.09),3.);
        col+=starfield((p-vec2(0,t*.036))*23.);
    }else if(world==4){
        col=col.gbr;
        col+=vec3(.07,.38,.25)*halo(abs(p.x)-.49,68.)*windowAt(p.y,0.,.31,.04)*haze(p*vec2(297.,24.)+t);
    }else if(world==5){
        col*=vec3(.33,.23,.54);
        col+=starfield(p*83.)*1.35;
    }else if(world==6){
        col+=honey*exp(-r*6.)*(1.3+u_bass)+fire*halo(r-.13,29.);
    }
    bool aquatic=encounter.x<1.5 || encounter.x==3. || encounter.x==4. || encounter.x==5. || encounter.x==8.;
    if(clock>=20. && (world!=1 || (!aquatic && depth==0.)))
        col=wildlife(col,lakePoint,wave,px);
    if(clock<20.){
        vec2 anchor=uv-helm.xy*.17;
        float a=atan(anchor.y,anchor.x);
        float rain=haze(vec2(a*70.,length(anchor)*12.+clock*5.));
        col+=vec3(.16,.69,1.)*rain*rain*rain*windowAt(clock,2.,7.,1.7)*length(anchor);
        float conduit=windowAt(clock,5.9,18.8,1.4);
        if(conduit>0.) col=mix(col,crossing(uv,clock),conduit);
        float dark=windowAt(clock,10.7,journey.z>.5?17.6:14.4,1.18);
        col=mix(col,vec3(.42,.13,.095)*halo(length(uv)-.044-.015*u_beat,92.),dark);
        if(journey.z>.5 && clock>12.8 && clock<16.6)
            col=watcher(uv,clock);
    }
    vec3 axis = vec3(.57735027);
    float angle = u_grade.x+u_layers.y*3.2;
    col = col*cos(angle)+cross(axis,col)*sin(angle)+axis*dot(axis,col)*(1.-cos(angle));
    col *= 1.-.39*smoothstep(.4,1.13,length(uv));
    gl_FragColor = vec4(max(vec3(0.),col+.026*(grain-.5)),1.);
}
