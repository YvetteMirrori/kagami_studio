using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;

// 最终导出：K 字形（竖杆 300）+ 分叉臂，深/浅两套。
//
// 深色版：黑底白形
// 浅色版：白底黑形
//
// 自适应图标的处理：
//   背景用 @color（values / values-night 各一份）
//   前景是单色的形，透明底，占「安全区」的约 92%
//   —— 108dp 的画布里，只有中间 72dp 是保证不被裁掉的
public static class IconExport
{
    const int BASE = 512;          // 设计基准画布
    const int SS = 4;              // 超采样倍率（大图缩小时更干净）
    const float SAFE = 300f;       // 字形包围盒目标边长
    const int EDGE0 = 100;
    const int EDGE1 = 412;

    // 定稿参数
    const float STEM_L = 140;
    const float STEM_W = 74;
    const float STEM_LEN = 300;
    const float ARM_W = 74;
    const float SPAN_X = 432;
    const float ARM_DY = 150;
    const float FORK_T = 0.40f;
    const float PRONG_W = 30;
    const float PRONG_GAP = 14;

    // ───────── 形状 ─────────

    static GraphicsPath RoundRect(int size, int r)
    {
        GraphicsPath p = new GraphicsPath();
        p.AddArc(0, 0, r * 2, r * 2, 180, 90);
        p.AddArc(size - r * 2, 0, r * 2, r * 2, 270, 90);
        p.AddArc(size - r * 2, size - r * 2, r * 2, r * 2, 0, 90);
        p.AddArc(0, size - r * 2, r * 2, r * 2, 90, 90);
        p.CloseFigure();
        return p;
    }

    static GraphicsPath StrokeLine(float x1, float y1, float x2, float y2, float width)
    {
        GraphicsPath src = new GraphicsPath();
        src.AddLine(x1, y1, x2, y2);
        Pen pen = new Pen(Color.Black, width);
        pen.StartCap = LineCap.Flat;
        pen.EndCap = LineCap.Flat;
        pen.LineJoin = LineJoin.Miter;
        src.Widen(pen);
        pen.Dispose();
        return src;
    }

    static void AddFork(GraphicsPath k, float x0, float y0, float x1, float y1)
    {
        float fx = x0 + (x1 - x0) * FORK_T;
        float fy = y0 + (y1 - y0) * FORK_T;

        GraphicsPath solid = StrokeLine(x0, y0, fx, fy, ARM_W);
        k.AddPath(solid, false);
        solid.Dispose();

        float dx = x1 - fx, dy = y1 - fy;
        float len = (float)Math.Sqrt(dx * dx + dy * dy);
        float nx = -dy / len, ny = dx / len;
        float off = PRONG_GAP / 2 + PRONG_W / 2;

        GraphicsPath a = StrokeLine(fx + nx * off, fy + ny * off, x1 + nx * off, y1 + ny * off, PRONG_W);
        k.AddPath(a, false); a.Dispose();
        GraphicsPath b = StrokeLine(fx - nx * off, fy - ny * off, x1 - nx * off, y1 - ny * off, PRONG_W);
        k.AddPath(b, false); b.Dispose();
    }

    static GraphicsPath Shape()
    {
        GraphicsPath k = new GraphicsPath(FillMode.Winding);
        k.AddRectangle(new RectangleF(STEM_L, 256 - STEM_LEN / 2, STEM_W, STEM_LEN));
        float sx = STEM_L + STEM_W - 14;
        AddFork(k, sx, 256, SPAN_X, 256 - ARM_DY);
        AddFork(k, sx, 256, SPAN_X, 256 + ARM_DY);
        return k;
    }

    /// <summary>量出字形的包围盒，并用它求出「居中 + 缩放到 SAFE」的变换</summary>
    static void ComputeTransform(out float scale, out float dx, out float dy,
                                 out float bx0, out float by0, out float bx1, out float by1)
    {
        GraphicsPath shape = Shape();
        Bitmap probe = new Bitmap(BASE, BASE);
        Graphics g = Graphics.FromImage(probe);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Color.Transparent);
        g.FillPath(Brushes.White, shape);
        g.Dispose();

        int x0 = BASE, y0 = BASE, x1 = 0, y1 = 0;
        for (int y = 0; y < BASE; y++)
            for (int x = 0; x < BASE; x++)
            {
                Color c = probe.GetPixel(x, y);
                if (c.A > 100 && c.R > 100)
                {
                    if (x < x0) x0 = x;
                    if (y < y0) y0 = y;
                    if (x > x1) x1 = x;
                    if (y > y1) y1 = y;
                }
            }
        probe.Dispose();

        float w = x1 - x0 + 1, h = y1 - y0 + 1;
        scale = SAFE / Math.Max(w, h);
        dx = 256 - ((x0 + x1) / 2f) * scale;
        dy = 256 - ((y0 + y1) / 2f) * scale;

        // 夹到安全区内
        float nx0 = x0 * scale + dx, nx1 = x1 * scale + dx;
        float ny0 = y0 * scale + dy, ny1 = y1 * scale + dy;
        if (nx0 < EDGE0) dx += EDGE0 - nx0;
        else if (nx1 > EDGE1) dx -= nx1 - EDGE1;
        if (ny0 < EDGE0) dy += EDGE0 - ny0;
        else if (ny1 > EDGE1) dy -= ny1 - EDGE1;

        bx0 = x0; by0 = y0; bx1 = x1; by1 = y1;
        shape.Dispose();
    }

    /// <summary>把字形变换到 BASE 画布的最终位置</summary>
    static GraphicsPath PlacedShape()
    {
        float scale, dx, dy, a, b, c, d;
        ComputeTransform(out scale, out dx, out dy, out a, out b, out c, out d);
        GraphicsPath shape = Shape();
        GraphicsPath p = (GraphicsPath)shape.Clone();
        shape.Dispose();
        Matrix m = new Matrix();
        m.Translate(dx, dy);
        m.Scale(scale, scale, MatrixOrder.Prepend);
        p.Transform(m);
        m.Dispose();
        return p;
    }

    // ───────── 导出 ─────────

    static Bitmap Downscale(Bitmap src, int size)
    {
        Bitmap outBmp = new Bitmap(size, size);
        Graphics g = Graphics.FromImage(outBmp);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.SmoothingMode = SmoothingMode.HighQuality;
        g.DrawImage(src, new Rectangle(0, 0, size, size));
        g.Dispose();
        return outBmp;
    }

    /// <summary>调试：返回变换参数和最终包围盒</summary>
    public static string Debug()
    {
        float scale, dx, dy, a, b, c, d;
        ComputeTransform(out scale, out dx, out dy, out a, out b, out c, out d);

        GraphicsPath art = Shape();
        Matrix m = new Matrix();
        m.Translate(dx, dy);
        m.Scale(scale, scale, MatrixOrder.Prepend);
        art.Transform(m);
        m.Dispose();
        RectangleF r = art.GetBounds();
        art.Dispose();

        return string.Format(
            "scale={0:F4} dx={1:F1} dy={2:F1} | 原始bbox=({3},{4})-({5},{6}) | 变换后=({7:F0},{8:F0})-({9:F0},{10:F0}) 中心=({11:F0},{12:F0})",
            scale, dx, dy, a, b, c, d,
            r.X, r.Y, r.Right, r.Bottom,
            r.X + r.Width / 2, r.Y + r.Height / 2);
    }

    /// <summary>完整图标（圆角方形底 + 字形）。dark=true 黑底白形</summary>
    public static void Full(string path, int size, bool dark, bool round)
    {
        Full(path, size, dark ? Color.Black : Color.White, dark ? Color.White : Color.Black, round);
    }

    /// <summary>完整图标，自定义底色和字形色</summary>
    public static void Full(string path, int size, Color bgColor, Color fgColor, bool round)
    {
        float scale, dx, dy, a, b, c, d;
        ComputeTransform(out scale, out dx, out dy, out a, out b, out c, out d);

        int big = BASE * SS;
        Bitmap canvas = new Bitmap(big, big);
        Graphics g = Graphics.FromImage(canvas);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Color.Transparent);

        GraphicsPath bg = round ? (GraphicsPath)new GraphicsPath() : RoundRect(big, 112 * SS);
        if (round)
        {
            bg = new GraphicsPath();
            bg.AddEllipse(0, 0, big, big);
        }

        using (SolidBrush bgb = new SolidBrush(bgColor))
            g.FillPath(bgb, bg);
        g.SetClip(bg);

        GraphicsPath art = Shape();
        Matrix m = new Matrix();
        m.Translate(dx * SS, dy * SS);
        m.Scale(scale * SS, scale * SS, MatrixOrder.Prepend);
        art.Transform(m);
        m.Dispose();
        using (SolidBrush fgb = new SolidBrush(fgColor))
            g.FillPath(fgb, art);
        art.Dispose();

        g.ResetClip();
        g.Dispose();
        bg.Dispose();

        Bitmap outBmp = Downscale(canvas, size);
        canvas.Dispose();
        outBmp.Save(path, System.Drawing.Imaging.ImageFormat.Png);
        outBmp.Dispose();
    }

    /// <summary>
    /// 自适应图标的前景：透明底 + 单色字形。
    /// 字形占「安全区」（画布的 72/108）的 safeFrac。
    /// </summary>
    public static void Foreground(string path, int size, bool white, float safeFrac)
    {
        Foreground(path, size, white ? Color.White : Color.Black, safeFrac);
    }

    /// <summary>自适应图标前景，自定义字形颜色</summary>
    public static void Foreground(string path, int size, Color fgColor, float safeFrac)
    {
        // 先把字形变换到 BASE 坐标，再整体缩放塞进安全区
        GraphicsPath art = PlacedShape();

        // 量变换后的包围盒（就是 SAFE 见方，再算上可能的夹取）
        RectangleF b = art.GetBounds();
        float target = size * (72f / 108f) * safeFrac;
        float k = target / Math.Max(b.Width, b.Height);

        int big = size * SS;
        Bitmap canvas = new Bitmap(big, big);
        Graphics g = Graphics.FromImage(canvas);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Color.Transparent);

        Matrix m = new Matrix();
        m.Translate(big / 2f - (b.X + b.Width / 2f) * k * SS, big / 2f - (b.Y + b.Height / 2f) * k * SS);
        m.Scale(k * SS, k * SS, MatrixOrder.Prepend);
        art.Transform(m);
        m.Dispose();

        using (SolidBrush brush = new SolidBrush(fgColor))
            g.FillPath(brush, art);
        art.Dispose();
        g.Dispose();

        Bitmap outBmp = Downscale(canvas, size);
        canvas.Dispose();
        outBmp.Save(path, System.Drawing.Imaging.ImageFormat.Png);
        outBmp.Dispose();
    }
}
