// water.frag.glsl —— S5 实现
// 覆盖 Reflector 的 shader：扰动法线（程序化噪声 DataTexture）+ Fresnel（掠射角更镜面）
// + 把 (1−F) 混合到池底颜色 + 滚动 caustics。真折射不做。
