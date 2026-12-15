#ifdef GL_ES
#extension GL_OES_standard_derivatives : enable
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER
varying vec3 vN, vP, vEdge;
varying float vSeed;
uniform vec4 u_light; // time, beat, treble, hue
uniform vec4 u_pose;

// Strips of light reflected from the vault and refracted through the pavilion.
float strip(vec3 r,vec3 axis,float width) {
    float d = dot(r,axis);
    return exp(-width*d*d);
}
void main() {
    vec3 n = normalize(vN);
    vec3 eye = normalize(vec3(0.,0.,4.2)-vP);
    vec3 r = reflect(-eye,n);
    float t = u_light.x;
    float rim = pow(1.-clamp(abs(dot(n,eye)),0.,1.),3.);
    vec3 through = refract(-eye,n,.53);
    vec2 uv = vP.xy + .62*through.xy;
    float a = atan(uv.y,uv.x+.00001);
    float veins = .5+.5*cos(11.*a+9.*length(uv)+2.*sin(5.*a-t));
    // Internal reflection from the pointed back through the flat table.
    float pavilion = abs(fract(6.*a/6.2831853+.5)-.5);
    float glint = .5+.5*cos(18.*pavilion+15.*length(uv)-t*1.4);
    float fire = pow(veins,5.)*exp(-1.3*length(uv));
    float cut = .5+.5*sin(19.*r.x+8.*r.z+4.*vP.y+.9*t);
    vec3 c = mix(vec3(.085,.001,.049),vec3(.97,.018,.18),
                 .14+.77*cut+.07*sin(a*3.));
    c *= .53+.47*smoothstep(.05,.34,length(uv))+.45*glint;
    c += vec3(.88,.08,.25)*(fire+.13*u_light.y);
    c += vec3(.45,.034,.5)*(.5+.5*r.y)*(.26+.74*rim);
    c += vec3(.15,.66,.91)*strip(r,vec3(.87,.34,.32),140.)*(.46+.6*rim);
    c += vec3(1.,.66,.45)*strip(r,vec3(-.38,.73,.24+.16*sin(t)),320.);
    c += vec3(1.,.78,.72)*strip(r,vec3(.34,.71,-.54),590.);
    c += vec3(.91,.34,.19)*rim;
    // Thin polished edges, restricted to steep facets, keep the table clear.
    vec3 e = vEdge/max(fwidth(vEdge),vec3(.0001));
    float edge = 1.-smoothstep(.0,.86,min(e.x,min(e.y,e.z)));
    c += vec3(.98,.53,.38)*edge*(.07+.44*rim+.37*u_pose.z);
    float spark = pow(.5+.5*sin(vSeed*239.+2.8*t),18.);
    c += (u_pose.z+.17*u_light.z)*spark*vec3(1.,.85,.67);
    c = mix(c,c.bgr,u_pose.z*smoothstep(.44,.56,vSeed));
    vec3 axis = vec3(.57735027);
    float cs = cos(u_light.w);
    c = c*cs+cross(axis,c)*sin(u_light.w)+axis*dot(axis,c)*(1.-cs);
    gl_FragColor = vec4(max(c,vec3(0.)),1.);
}
