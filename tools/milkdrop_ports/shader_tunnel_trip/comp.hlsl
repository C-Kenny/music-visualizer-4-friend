// Show the feedback buffer with a soft glow, so trails read as light.
shader_body
{
    float3 picture = tex2D(sampler_main, uv).xyz;
    ret = picture + GetBlur1(uv) * 0.6;
}
