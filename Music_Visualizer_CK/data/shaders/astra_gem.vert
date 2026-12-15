#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
attribute vec4 position;
attribute vec3 normal;
attribute vec4 facet; // centroid and stable random number
attribute vec3 corner; // barycentric coordinates
uniform vec4 u_pose; // yaw, pitch, disassembly, flight
varying vec3 vN, vP, vEdge;
varying float vSeed;

mat2 turn(float a) {
    return mat2(cos(a),sin(a),-sin(a),cos(a));
}
void main() {
    float k = facet.w;
    vec3 anchor = facet.xyz;
    vec3 local = position.xyz-anchor;
    vec3 n = normal;
    float spread = u_pose.z;
    // Each cut follows a reversible arc, even if another cue arrives mid-flight.
    mat2 tumble = turn(spread*(k-.5)*8.);
    local.xy = tumble*local.xy;
    n.xy = tumble*n.xy;
    mat2 pitch = turn(u_pose.y);
    mat2 yaw = turn(u_pose.x);
    vec3 p = anchor+local*(1.-spread*.55);
    p.yz = pitch*p.yz;
    n.yz = pitch*n.yz;
    p.xz = yaw*p.xz;
    n.xz = yaw*n.xz;
    float a = atan(anchor.y,anchor.x+.00001)+spread*(1.1+3.5*k+.52*sin(.38*u_pose.w));
    float radius = (.94+1.72*k)*spread;
    p.xy += vec2(1.25*cos(a),sin(a))*radius;
    p.z += spread*(1.8*k-.9);
    vN = n;
    vP = p;
    vEdge = corner;
    vSeed = k;
    gl_Position = transformMatrix*vec4(p,1.);
}
