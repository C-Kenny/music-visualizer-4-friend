#ifdef GL_ES
precision highp float;
#endif
uniform vec2 u_resolution, u_layers, u_grade;
uniform float p_lens, u_pulse;
uniform float u_time, u_phase, u_bass, u_mid, u_high, u_beat;
uniform vec3 u_emission;
uniform vec2 u_age;
uniform vec4 u_crew; // dance phase, eased beat, fishing clock, release phase
uniform float p_pan, p_lift, p_swell;

float hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

float ridge(float x) {
    return .48*sin(6.*x) + .23*sin(17.*x+2.) + .12*sin(37.*x)
         + .06*sin(81.*x+1.) + .03*sin(155.*x);
}

// A local side view of Reef3DView's 380-unit skiff. Positive y is up.
// Limit the crew work to a small box around the boat and its reflection.
float segment(vec2 p, vec2 a, vec2 b) {
    vec2 v = b-a;
    return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.,1.));
}

// Jointed limbs keep a constant reach when hands swing past the head.
vec2 heading(float a) { return vec2(sin(a),cos(a)); }

float arm(vec2 p, vec2 shoulder, float angle, float bend, out vec2 hand) {
    vec2 elbow = shoulder+.010*heading(angle);
    hand = elbow+.010*heading(angle+bend);
    return min(segment(p,shoulder,elbow),segment(p,elbow,hand))-.002;
}

vec3 skiff(vec3 bg, vec2 p, float aa, float reflection, float haul) {
    if (abs(p.x) > .118 || p.y > .125) return bg;
    float d = 1.;
    vec3 light = vec3(0.);
    if (abs(p.x)<.104) {
        for (int i=0;i<4;i++) {
            float id = float(i);
            float beat = u_crew.y;
            float a = u_crew.x*(1.+.07*id)+id*1.6;
            float sway = sin(a);
            float dip = .0025*cos(2.*a)-.004*beat;
            // From stern to bow: overhead sweep, alternating punches,
            // low side shuffle, and a two-arm wave.
            vec2 angles;
            float bend = .63;
            if (i==0) {
                angles = vec2(-.58,.55)+.63*sway;
            } else if (i==1) {
                angles = vec2(-1.45,.92)+.93*cos(1.6*a);
                bend += .34*sin(a);
            } else if (i==2) {
                dip -= .003*(1.+cos(a));
                angles = vec2(-2.16,1.98)+.48*sin(2.*a);
                bend = 1.25+.38*sway;
            } else {
                angles = vec2(-1.12+.86*sin(a),1.18+.82*sin(a+.98));
                bend = .5+.32*cos(a);
            }
            vec2 feet = vec2((id-1.5)*.027,.014);
            vec2 hip = feet+vec2(.002*sway,.024+dip);
            vec2 neck = hip+.021*heading(.21*sin(a+.5));
            d = min(d,length(p-neck-vec2(.001*sway,.007))-.0054);
            d = min(d,segment(p,hip,neck)-.005);
            d = min(d,segment(p,hip,feet-vec2(.006,0.))-.003);
            d = min(d,segment(p,hip,feet+vec2(.006,0.))-.003);
            vec2 left,right;
            d = min(d,arm(p,neck-vec2(.003,0.),angles.x,bend,left));
            d = min(d,arm(p,neck+vec2(.003,0.),angles.y,-bend,right));
            bool southpaw = i==0 || i==2;
            vec2 hand = southpaw ? left : right;
            float tilt = (southpaw ? -.46 : .46)+.68*sin(a+.8);
            vec2 stick = heading(tilt);
            float baton = segment(p,hand+.002*stick,hand+.017*stick);
            vec3 neon = southpaw ? vec3(.24,1.,.04) : vec3(1.,.92,.06);
            light += neon*(.36+.23*beat)*exp(-310.*baton)*u_grade.y
                   + (neon+.28)*(1.-smoothstep(.001,.001+aa,baton));
        }
    }
    vec2 shoulder = vec2(-.071+.005*haul,.04+.004*haul);
    d = min(d,length(p-shoulder-vec2(-.001,.006))-.0056);
    d = min(d,segment(p,vec2(-.066,.019),shoulder)-.006);
    d = min(d,segment(p,shoulder,vec2(-.083,.029+.012*haul))-.0026);
    float rim = .018+.006*cos(26.*p.x+3.14)+.014*smoothstep(.05,.105,p.x);
    float hull = max(max(p.y-rim,-p.y),max(-p.x-.082-.34*p.y,p.x-.068-1.05*p.y));
    d = min(d,hull);
    float edge = 1.-smoothstep(-aa,aa,d);
    vec3 paint = vec3(.012,.011,.035);
    paint += vec3(.6,.23,.086)*exp(-abs(p.y-rim)*720.);
    paint += vec3(.36,.094,.045)*exp(-abs(p.y-.006)*650.);
    vec3 silhouette = mix(bg,paint,edge);
    silhouette += light;
    silhouette += vec3(1.,.45,.13)*exp(-240.*length(p-vec2(.076,.026)));
    return mix(bg,silhouette,reflection);
}

// A circular packet on the water plane, foreshortened toward the horizon.
// Vertical displacement and radial slope affect both highlights and reflection.
float ripple(vec2 p, vec2 origin, float age, float speed) {
    vec2 delta = (p-origin)*vec2(1.,2.55);
    float dist = length(delta);
    float x = dist-age*speed;
    float envelope = smoothstep(0.,.18,age)*(1.-smoothstep(1.4,3.,age));
    return envelope*cos(209.*x)*exp(-abs(x)*34.);
}

vec2 boatAt(float t) {
    // Same two drifting harmonics as UnderwaterReefScene.updateBoat().
    float a = t*.15707963;
    float x = .7*sin(a)+.3*sin(a*2.3+1.);
    float z = .7*sin(a*.8+2.)+.3*sin(a*1.9);
    return vec2(-.17+.21*x,-.13+.027*z+.002*sin(2.4*t));
}

// The mouth stays on the line while the tail wriggles below it.
vec3 catchFish(vec3 bg, vec2 p, float aa, float clock, float visible) {
    if (visible<=0. || abs(p.x)>.054 || abs(p.y)>.06) return bg;
    float angle = .33*sin(13.*clock)+.22;
    vec2 q = vec2(dot(p,heading(angle+1.5708)),dot(p,heading(angle)));
    float body = length((q+vec2(0.,.015))*vec2(1.75,1.))-.016;
    float tail = max(abs(q.y+.035)-.008,abs(q.x+.004*sin(19.*clock))+.83*(q.y+.027));
    vec3 scales = mix(vec3(1.,.43,.044),vec3(1.,.95,.26),smoothstep(-.008,.007,q.x));
    scales += .12*cos(525.*q.y);
    float eye = length(q-vec2(.002,-.009));
    scales *= .08+.92*smoothstep(.001,.001+aa,eye);
    return mix(bg,scales,visible*(1.-smoothstep(0.,aa,min(body,tail))));
}

// A little rounded dorsal fin breaks the surface, glides, then dives.
// Its two rings stay at the points where it entered and left the water.
vec3 visit(vec2 p, vec2 start, float side, float age, float aa, inout float rings) {
    vec2 travel = vec2(.14*side,-.019);
    float glide = smoothstep(0.,2.5,age);
    rings += .68*ripple(p,start,age,.104);
    rings += .83*ripple(p,start+travel,max(age-2.5,0.),.112);
    vec2 q = p-start-glide*travel;
    q.x *= side;
    if (age>2.5 || abs(q.x)>.064 || abs(q.y)>.05) return vec3(0.);
    float rise = smoothstep(0.,.55,age)*(1.-smoothstep(1.95,2.5,age));
    float y = q.y+.034*(1.-rise);
    float back = length(vec2(q.x+.042,y-.014))-.028;
    float front = length(vec2(q.x+.030,y+.021))-.057;
    float fin = max(max(-q.y,max(-back,front)),max(-.021-q.x,y-.031));
    float mask = 1.-smoothstep(0.,aa,fin);
    float foam = exp(-abs(q.y+.22*abs(q.x))*530.-abs(q.x)*35.)*rise;
    float rim = .28+.64*exp(-abs(front)*350.);
    return vec3(mask,foam,rim*mask);
}

void main() {
    vec2 p = (gl_FragCoord.xy - .5*u_resolution) / u_resolution.y;
    p.y += .105;
    // Preserve the original default. Above it map the remaining stick travel
    // to the top of the visible sky, including the zoom pivot's movement.
    float top = .595/(.89*p_lens+.11);
    float lift = p_lift + (top-.35)*max(0.,(p_lift-.19)/.16);
    vec2 focus = vec2(p_pan*.16, .11*lift);
    p = focus + (p-focus)/p_lens;
    float pixel = 1.5/(u_resolution.y*p_lens);
    float t = u_phase;
    float water = max(0.,-p.y);
    float swell = p_swell*(.65 + 1.8*u_bass);
    float z = log(1.+water*12.);
    vec2 boat = boatAt(t);
    vec2 lineOffset = vec2(-.204,-.038);
    vec2 lure = boat+lineOffset;
    // The float dips just before each small ring leaves the line.
    lure.y -= .004*exp(-6.*u_age.x)*sin(18.*u_age.x);
    float clock = u_crew.z;
    float haul = smoothstep(4.,5.45,clock)*(1.-smoothstep(6.22,7.,clock));
    float splashAge = max(clock-7.,0.);
    float rings = 0.;
    vec3 fins = vec3(0.);
    float wave = 0.;
    if (p.y<0.) {
        // Cross swells of different wavelengths, bent by a slower current.
        float current = sin(p.x*11.+z*3.+t*.67)+.5*sin(p.x*27.-z*6.-.83*t);
        wave = .64*sin(63.*z-2.*t+4.*current)
             + .48*sin(105.*z-3.*t+p.x*42.+current)
             + .34*sin(154.*z+t-p.x*53.+2.*sin(23.*p.x+t));
        rings = ripple(p,boatAt(u_emission.x)+lineOffset,u_age.x,.109)
              * (1.-smoothstep(4.,5.,clock)+smoothstep(7.,8.,clock));
        rings += .7*ripple(p,boatAt(u_emission.y)+vec2(.068,0.),u_age.y,.084);
        rings += 1.35*ripple(p,boatAt(u_crew.w)+lineOffset,splashAge,.155);
        // Alternating visits, staggered so a creature is usually in view.
        for (int i=0;i<3;i++) {
            float cycle = u_time+2.*float(i);
            float side = i==1 ? -1. : 1.;
            vec2 seed = vec2(float(i),floor(cycle/6.));
            float x = i==0 ? .09 : (i==1 ? -.58 : .44);
            vec2 start = vec2(x+.18*(hash(seed+3.2)-.5),-.09-.21*hash(seed+8.));
            fins += visit(p,start,side,mod(cycle,6.),pixel,rings);
        }
        rings += 1.8*ripple(p,boatAt(u_emission.z)+lineOffset,u_pulse*1.5,.23);
        wave += rings;
    }
    vec2 q = vec2(p.x,abs(p.y));
    q.x += water*swell*(wave*.36 + .14*u_beat*sin(29.*z-5.*t));
    q.y += water*.105*wave*swell;
    vec2 moon = q - vec2(p_pan,lift);
    float r = length(moon);
    float radius = .164 + .033*u_bass;
    vec3 gold = vec3(1.,.49,.23);
    vec3 sky = mix(vec3(.74,.22,.24),vec3(.015,.021,.097),smoothstep(-.14,.49,q.y));
    sky += gold*.42*u_grade.y*exp(-5.*r);
    float curtain = .31+.07*sin(q.x*5.+.42*t)+.036*sin(q.x*11.-.3*t);
    float ray = .6+.24*sin(98.*q.x+3.*sin(q.x*21.+t))+.16*cos(173.*q.x-t);
    float veil = exp(-abs(q.y-curtain)*(q.y>curtain ? 7. : 55.));
    sky += mix(vec3(.12,.95,.67),vec3(.51,.22,.9),.5+.5*sin(7.*q.x-t*.2))
         * veil*ray*u_layers.y*(.56+.45*u_mid)*u_grade.y;
    vec2 cell = q*105.;
    float seed = hash(floor(cell));
    sky += smoothstep(.974,1.,seed)*(1.-smoothstep(.0,.15,length(fract(cell)-.5)))
         * (.65+.3*sin(u_time*1.5+seed*600.)+u_high)*smoothstep(.16,.4,q.y);
    // A fine orbital arc outside a softly striated copper disc.
    sky += gold*.65*exp(-abs(r-radius-.032-.012*u_beat)*400.);
    vec3 disk = mix(vec3(1.,.32,.17),vec3(1.,.96,.69),smoothstep(-radius,radius,moon.y));
    disk *= .95+.05*sin(q.y*205.+ridge(q.x*.65)*6.+t*.3);
    sky = mix(sky,disk,1.-smoothstep(radius,radius+pixel,r));
    // Slide the occulting disc across the sun and leave a thin corona.
    float mask = length(moon-vec2((1.-u_layers.x)*.43,0.));
    float eclipse = 1.-smoothstep(radius*.93,radius*.93+pixel,mask);
    sky = mix(sky,vec3(.022,.012,.049),eclipse*(1.-smoothstep(radius,radius+pixel,r)));
    sky += gold*u_layers.x*u_grade.y*.85*exp(-50.*abs(r-radius));
    float pulse = smoothstep(0.,.09,u_pulse)*(1.-smoothstep(.4,1.8,u_pulse));
    float ring = r-radius-.46*u_pulse;
    sky += gold*pulse*u_grade.y*exp(-abs(ring)*140.);
    for (int i=0;i<4;i++) {
        float k = float(i);
        float x = q.x + .008*t*(k+1.) + 4.*k;
        float h = .115-.031*k + (.095+.024*u_mid)*ridge(x)
                + .075*abs(q.x-p_pan) - .04*exp(-14.*abs(q.x-p_pan));
        vec3 rock = mix(vec3(.31,.14,.29),vec3(.014,.028,.094),k/3.);
        rock += vec3(.86,.35,.23)*exp(-42.*abs(q.y-h))*.22;
        sky = mix(sky,rock,smoothstep(h-pixel,h+pixel,q.y)*-1.+1.);
    }
    vec3 sea = sky*vec3(.72,.75,.91)*exp(-water*2.7) + vec3(.006,.045,.095);
    float glint = exp(-abs(q.x-p_pan)*9.);
    sea += (gold*glint + vec3(.045,.36,.48)*(.4+u_high))
         * smoothstep(.48,1.65,wave+.25*u_beat)*(.48+water);
    sea += mix(vec3(.12,.52,.67),gold,glint)*max(0.,rings)*(.62+.42*u_high);
    sea = mix(sea,vec3(.025,.12,.16),fins.x)
        + vec3(.18,.72,.82)*fins.z + vec3(.44,.9,1.)*fins.y;
    // Composite above the horizon too, so the tip never gets clipped
    // when the skiff is at the far end of its drift.
    vec3 col = mix(sea,sky,smoothstep(-pixel,pixel,p.y));
    vec2 local = p-boat;
    float bob = .04*sin(.7*t);
    float surface = local.y-local.x*bob;
    float reflected = step(surface,0.);
    vec2 proj = vec2(local.x,abs(surface));
    proj.x += reflected*abs(surface)*wave*.28;
    proj.y *= 1.+reflected*.12*wave;
    col = skiff(col,proj,pixel,mix(1.,.62*exp(-14.*abs(surface)),reflected),haul);
    vec2 grip = boat+vec2(-.083,.029-.083*bob+.012*haul);
    vec2 tip = grip+.095*heading(-.98+.59*haul-.08*u_crew.y);
    vec2 hook = mix(lure,boat+vec2(-.132+.006*sin(8.*clock),.064),haul);
    hook.y += .016*sin(3.14159*haul);
    // Throw a short arc of spray on re-entry.
    if (splashAge>0. && splashAge<.55) {
        vec2 splash = boatAt(u_crew.w)+lineOffset;
        for (int i=0;i<5;i++) {
            float n = float(i)-2.;
            vec2 drop = splash+splashAge*vec2(.067*n,.28-.035*abs(n)-.6*splashAge);
            col += vec3(.48,.91,1.)*exp(-410.*length(p-drop))*(1.-smoothstep(.23,.48,splashAge));
        }
    }
    float rod = segment(p,grip,tip);
    float line = segment(p,tip,hook);
    col = mix(col,vec3(.012,.011,.035),1.-smoothstep(.0005,.0005+pixel,rod));
    col += vec3(.66,.68,.76)*.54*(1.-smoothstep(0.,pixel,line));
    col += gold*exp(-400.*length(p-hook))*(1.+u_crew.y);
    col = catchFish(col,p-hook,pixel,clock,smoothstep(0.,.23,haul));
    col += .026*(hash(gl_FragCoord.xy)-.5);
    // Rotate around the neutral grey axis so whites stay neutral.
    vec3 axis = vec3(.57735027);
    float cs = cos(u_grade.x);
    col = col*cs + cross(axis,col)*sin(u_grade.x) + axis*dot(axis,col)*(1.-cs);
    gl_FragColor = vec4(max(col,vec3(0.)),1.);
}
