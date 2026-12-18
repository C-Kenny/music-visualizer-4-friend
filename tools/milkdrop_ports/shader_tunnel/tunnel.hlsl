// data/shaders/tunnel.glsl translated to MilkDrop HLSL, shared by the
// faithful and trip flavours. Comments in tunnel.glsl explain the maths.
// Inputs from per_frame.eel: q1 travel, q2 bass, q3 mid, q4 high, q5 beat.
// Knobs at their defaults: twist 1, spokes 12. Whole numbers are written
// without ".0" (projectM 3.1.12 rejects "1.0", see build.py).

float stripe(float x, float width)
{
    float distanceFromLine = abs(frac(x) - 0.5);
    return 1 - smoothstep(0, width, distanceFromLine);
}

float3 palette(float t)
{
    return 0.5 + 0.5 * cos(6.2831853 * (t + float3(0, 0.33, 0.67)));
}

// The tunnel at screen position uv01 (0..1, as MilkDrop's uv).
float3 tunnel(float2 uv01)
{
    float2 p = (uv01 - 0.5) * float2(texsize.x / texsize.y, 1);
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
    return colour;
}
