// Feedback: last frame (already zoomed and turned by per_frame.eel), faded,
// with the tunnel drawn on top. The fade is about 6 percent per frame, so
// trails last roughly a second at 60 fps. Draw at uv, not uv_orig: on
// projectM 3.1.12 uv_orig is not the plain screen position and the tunnel
// drifts off-centre.
#include "../shader_tunnel/tunnel.hlsl"

shader_body
{
    float3 previous = tex2D(sampler_main, uv).xyz;
    float3 trails = previous * 0.94 - 0.004;
    ret = max(trails, tunnel(uv));
}
