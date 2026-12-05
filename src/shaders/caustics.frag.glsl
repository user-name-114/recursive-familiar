// caustics.frag.glsl —— 池底滚动焦散（SPEC §2.8）
// 迭代式正弦干涉取脊线：uv 周期为 1（可平铺），与瓷砖共用世界锚定坐标，不做屏幕空间。
// 返回 0..1.5 的亮线强度。4 次迭代，单像素成本远低于一张焦散贴图，也不需要外部素材。
float caustics( vec2 uv, float t ) {
	const float TAU = 6.28318530718;
	const float INTEN = 0.005;
	vec2 p = mod( uv * TAU, TAU ) - 250.0;
	vec2 i = p;
	float c = 1.0;
	for ( int n = 0; n < 4; n ++ ) {
		float tt = t * ( 1.0 - ( 3.5 / float( n + 1 ) ) );
		i = p + vec2( cos( tt - i.x ) + sin( tt + i.y ), sin( tt - i.y ) + cos( tt + i.x ) );
		c += 1.0 / length( vec2( p.x / ( sin( i.x + tt ) / INTEN ), p.y / ( cos( i.y + tt ) / INTEN ) ) );
	}
	c /= 4.0;
	c = 1.17 - pow( c, 1.4 );
	return pow( abs( c ), 8.0 );
}
