// data/shaders/tunnel.glsl translated to MilkDrop HLSL. Comments there
// explain the maths; the only changes are names (see the translation table in
// documentation/handoff/milkdrop_scene_ports.md) and inputs:
//   q1 travel, q2 bass, q3 mid, q4 high, q5 beat pulse (set in per_frame.eel)
//   knobs at their defaults: twist 1, spokes 12

float stripe(float x, float width)
{
    float distanceFromLine = abs(frac(x) - 0.5);
    return 1 - smoothstep(0, width, distanceFromLine);
}

float3 palette(float t)
{
    return 0.5 + 0.5 * cos(6.2831853 * (t + float3(0, 0.33, 0.67)));
}

shader_body
{
    float2 p = (uv - 0.5) * float2(texsize.x / texsize.y, 1);
    float radius = length(p);
    float angle = atan2(p.y, p.x);
    float depth = 1 / (radius + 0.05);

    float rings = stripe(depth * 0.35 + q1, 0.05 + 0.10 * q2);
    float spokes = stripe(angle / 6.2831853 * 12 + depth * 0.05, 0.05);
    float pattern = max(rings, spokes * 0.7);

    float3 colour = palette(depth * 0.05 + q1 * 0.08 + q3 * 0.25 + time * 0.02) * pattern;
    colour += palette(depth * 0.05 + 0.5) * 0.06 * (0.5 + q4);
    colour *= smoothstep(0.02, 0.40, radius);
    colour *= 1 + 0.20 * q5;
    ret = colour;
}
