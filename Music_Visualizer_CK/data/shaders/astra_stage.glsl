// Astra. A procession of luminous lancet windows around the emblem.
// Each arch is built in log-polar space. Moving one bay forward doubles its
// apparent size. The angle folds keep the vault continuous across atan's seam.
#ifdef GL_ES
precision highp float;
#endif
uniform vec2 u_jewels; // size and eased beat
uniform vec4 u_choir; // wings, vocals, hats, halo radius
uniform vec2 u_resolution, u_center;
uniform float u_time, u_phase, u_bass, u_mid, u_high, u_beat, u_mode;
uniform vec4 u_stage; // twist, hue in radians, illumination, seconds since strike

float randomCell(vec2 p) {
    vec3 v = fract(p.xyx*vec3(.1031,.1030,.0973));
    v += dot(v, v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
}

// Particles stay in their own polar lanes. Their trails lengthen on high notes.
float sparks(float a,float z,float lanes,float seed) {
    vec2 uv = vec2(a*lanes, z*7.);
    vec2 cell = floor(uv);
    cell.x = mod(cell.x,lanes);
    float id = randomCell(cell+seed);
    vec2 offset = fract(uv)-.5 + .35*vec2(sin(id*56.),cos(id*27.));
    offset.y *= .74-.44*u_high;
    float d = length(offset);
    return smoothstep(.56,1.,id)*(.7+.3*sin(id*100.+2.*u_time))
         * (exp(-d*37.)+ .14*exp(-d*8.));
}

// A fan of light threads behind each live channel. The two lobes share a
// root and bend in opposite directions as the vocal band opens the fan.
vec3 plumage(vec2 p, float t, vec3 ice, vec3 rose, vec3 gold) {
    float x = abs(p.x)-u_choir.w*.84;
    if (x<0. || u_choir.x<.001) return vec3(0.);
    float span = max(.38,.5*u_resolution.x/u_resolution.y-u_choir.w*.8);
    float u = clamp(x/span,0.,1.);
    float lift = .5+.5*sin(.9*t-4.*u);
    float root = sin(3.14159*u);
    float y = p.y-.055*root*sin(5.*u-.95*t);
    float side = sign(y);
    float crest = .095+(.18+.18*u_choir.y+.04*u_bass)*lift;
    float height = .004+(.66+.18*side)*crest*(.92*root+.35*u);
    float v = abs(y)/height;
    if (v>1.28) return vec3(0.);
    float bend = v+.083*sin(6.*u-t+4.*v)*v*(1.-v);
    float threads = bend*22.+1.7*sin(4.*bend+u*3.-t*.42);
    float d = abs(fract(threads)-.5);
    float w = max(.013, 8.0/(height*u_resolution.y));
    float lines = (.055+.22*exp(-d/w))*min(1.,.16/w);
    float rim = exp(-abs(v-1.)*75.);
    float taper = smoothstep(0.,.09,u)*(1.-smoothstep(.72,1.,u));
    float strand = .5+.5*sin(8.*v-5.*u+.97*t);
    float jewels = pow(.5+.5*cos(67.*u-12.*t+threads*1.7),12.);
    vec3 shade = mix(ice,rose,.5+.5*sin(4.*v+side*1.6+t*.43));
    vec3 light = shade*(lines*(.3+1.55*strand)+.044)*(1.-smoothstep(.93,1.,v));
    light += mix(shade,gold,.58)*(.55*rim+.15*exp(-abs(v-1.)*13.));
    light += gold*jewels*lines*(.3+1.15*u_choir.z)*(1.-smoothstep(.76,1.,v));
    return light*taper*u_choir.x;
}

// Fold the screen into four quadrants. Each contains one long, brilliant-cut
// stone. The crown tilts across the girdle while its silhouette stays sharp.
vec3 compassGem(vec3 bg, vec2 p, float aperture) {
    float scale = u_choir.w;
    float side = sign(p.x*p.y);
    float beat = u_jewels.y;
    float turn = .63+.055*sin(.59*u_phase)+.11*aperture;
    vec2 axis = vec2(cos(turn),sin(turn));
    vec2 normalAxis = vec2(-axis.y,axis.x);
    float orbit = scale*(1.15+.065*beat+.19*aperture);
    vec2 q = abs(p);
    vec2 local = vec2(dot(q,axis)-orbit,dot(q,normalAxis));
    float reach = scale*u_jewels.x*(.46+.085*beat+.055*u_choir.y);
    float tilt = sin(1.25*u_time+.52*u_phase+side*1.38);
    vec2 size = vec2(reach,reach*(.47+.065*tilt));
    vec2 v = local/size;
    if (max(abs(v.x),abs(v.y))>2.4) return bg;
    float cut = abs(v.x)+abs(v.y);
    float px = 1.4/(u_resolution.y*size.y);
    float glow = exp(-abs(cut-1.)*5.);
    vec3 gold = vec3(1.,.48,.19);
    vec3 pink = vec3(.99,.085,.28);
    vec3 frost = vec3(.2,.77,1.);
    bg += mix(pink,gold,.6)*glow*(.21+.22*beat+.18*aperture);

    // Move the table of the stone over a tiled set of triangular facets.
    // The four outer tips remain fixed during the tilt.
    vec2 facet = v;
    facet.y -= .35*tilt*max(0.,1.-cut);
    vec2 f = abs(facet);
    float face = f.x+f.y;
    float quadrant = sign(facet.x)+2.*sign(facet.y);
    float seam = f.x-f.y;
    float plane = step(.64,face)+step(.46,abs(seam))*.52;
    float glint = .5+.5*sin(1.6*quadrant+plane*1.57+sign(seam)*.85+2.9*tilt+1.35*face);
    vec3 glass = mix(vec3(.17,.026,.135),mix(pink,gold,.59+.36*facet.x),glint);
    glass *= .65+.44*face+.35*seam;
    glass += mix(frost,vec3(1.,.95,.78),glint)*pow(glint,6.)*(.62+.27*u_choir.z);
    glass += vec3(.55,.32,.24)*exp(-45.*abs(face-.64));
    glass += frost*.46*exp(-14.*abs(cut-.84))*max(0.,-tilt*sign(facet.y));
    glass += vec3(1.,.84,.59)*(.51+.4*glint)*exp(-abs(cut-.96)*34.);
    glass += frost*exp(-65.*abs(facet.y))*(.21+.2*tilt);
    vec3 col = mix(bg,glass,1.-smoothstep(1.-px,1.+px,cut));

    // A travelling point of light catches the long ridge on cymbal hits.
    vec2 star = v-vec2(.78*tilt,.0);
    float shine = exp(-7.*length(star))
                +exp(-abs(star.y)*95.-abs(star.x)*3.)
                +exp(-abs(star.x)*120.-abs(star.y)*3.);
    return col+vec3(1.,.91,.74)*shine*(.2+.6*u_choir.z+.33*beat);
}

void main() {
    vec2 p = (gl_FragCoord.xy-.5*u_resolution)/u_resolution.y-u_center;
    float r = max(length(p),.001);
    float a = atan(p.y,p.x+.00001);
    float z = log2(r/.32);
    float t = u_phase;
    float visible = smoothstep(.165,.4,r);
    float travel = z-.29*t;
    float strike = smoothstep(0.,.12,u_stage.w)*(1.-smoothstep(.65,1.95,u_stage.w));
    float ripple = strike*exp(-abs(r-.12-.73*u_stage.w)*14.);
    float twist = u_stage.x*.64+.055*sin(.41*t)+.045*u_beat;
    float b = a+twist*z+.08*sin(.44*t)+.32*u_mode*sin(.57*t);
    vec3 rose = vec3(1.,.085,.41);
    vec3 ice = vec3(.058,.72,1.);
    vec3 gold = vec3(1.,.52,.29);
    vec3 violet = vec3(.35,.095,.93);
    vec3 col = vec3(.006,.004,.027);
    // Soft backlight emerges around the edge of the foreground gem.
    col += mix(rose,violet,.43+.33*sin(3.*a+.5*t))*
           (.22+.21*u_bass+.32*ripple)*exp(-10.*abs(r-.22));
    vec3 light = vec3(0.);
    float fade = 1.-.78*smoothstep(.6,1.15,r);
    // Two interlocked ranks of arches. In the second look the stonework
    // opens into a spiralling lattice with long, sharp diamond apertures.
    for (int i=0;i<2;i++) {
        float k = float(i);
        float theta = 6.*b+3.14159*k+.25*k*sin(.45*t);
        float side = abs(fract(theta/6.2831853+.5)-.5)*2.;
        float arch = mix(pow(side,1.65),side,u_mode);
        float h = travel+.5*k+.54*arch;
        float rib = abs(fract(h)-.5);
        float rim = abs(rib-.058);
        float v = .5+.5*cos(theta*.5+1.2*k);
        vec3 edge = mix(mix(rose,gold,v),mix(violet,ice,v),k);
        float power = .24+.52*pow(.5+.5*cos(theta),3.)+.24*u_mid;
        light += edge*power*(.6*exp(-rib*145.)+.29*exp(-rib*23.)
                +.26*exp(-rim*220.));
        // Jewelled keystones echo the diamond fins of the original.
        float gem = abs(fract(travel+.5*k)-.5)+1.3*side;
        light += mix(edge,vec3(1.),.46)*(.74+.38*u_high)
                *(exp(-gem*23.)+.41*exp(-abs(gem-.085)*132.));
    }
    // Fan beams through haze. Keep their motion independent of the masonry.
    float fan = a+.17*sin(.4*t)+.045*sin(5.*a+.52*t);
    float ray = .5+.5*cos(16.*fan+.9*cos(8.*fan));
    float lace = .5+.5*cos(97.*fan+1.8*sin(27.*fan));
    vec3 haze = mix(ice,rose,.5+.5*cos(4.*a+.4*t));
    light += haze*(.09+.15*u_mid+.26*ripple)*pow(ray,5.)*(.48+.52*lace);
    light += violet*(.12+.11*u_bass)*pow(ray,1.5);
    light += mix(gold,ice,.63)*(.18+ripple+.21*u_high)*
             (sparks(a/6.2831853,z-.54*t,147.,7.)+
              sparks(a/6.2831853,z-.9*t,83.,31.));
    col += light*fade*visible*u_stage.z*(.89+.29*u_bass+.54*ripple);
    col += gold*.26*ripple*exp(-abs(r-.12-.73*u_stage.w)*100.);
    col += plumage(p,t,ice,rose,gold)*(.65+.42*u_stage.z);
    // The star is revealed gradually through the opening in the crown.
    float aperture = pow(max(0.,sin(1.5707963*u_stage.w)),2.);
    col += mix(rose,gold,.72)*aperture*exp(-21.*r)*(.9+.65*u_beat);
    col += gold*aperture*exp(-abs(p.y)*320.-abs(p.x)*8.);
    col += ice*aperture*exp(-abs(p.x)*420.-abs(p.y)*12.);
    col = compassGem(col,p,aperture);
    vec3 axis = vec3(.57735027);
    float c = cos(u_stage.y);
    col = col*c+cross(axis,col)*sin(u_stage.y)+axis*dot(axis,col)*(1.-c);
    gl_FragColor = vec4(max(col,vec3(0.)),1.);
}
