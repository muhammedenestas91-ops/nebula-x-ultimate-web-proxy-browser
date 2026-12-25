package app.nebulax.navigator;

import android.content.Context;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;
import android.widget.FrameLayout;

import java.util.ArrayList;
import java.util.List;

/**
 * The window's content: the page layer (one WebView per tab, the active one placed where the interface's page area
 * is) and the interface WebView over it, transparent where the page shows through.
 *
 * Every touch goes to one of them for the whole gesture: inside the page area, and not on a menu, dialog or list the
 * interface draws over the page, the page gets it; anywhere else the interface does.
 */
final class Stage extends FrameLayout {
    final FrameLayout pages;
    View ui;
    View custom; // a page's fullscreen video
    /** Page area and the interface's overlays on it, in pixels of the interface view. */
    Rect hole = null;
    final List<Rect> overlays = new ArrayList<>();
    private View target = null;

    Stage(Context ctx) {
        super(ctx);
        pages = new FrameLayout(ctx);
        addView(pages, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    void setUi(View v) {
        if (ui != null) removeView(ui);
        ui = v;
        addView(v, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        if (custom != null) custom.bringToFront();
    }

    private boolean activePageVisible() {
        for (int i = 0; i < pages.getChildCount(); i++) if (pages.getChildAt(i).getVisibility() == VISIBLE) return true;
        return false;
    }

    private View pick(float x, float y) {
        if (ui == null) return null;
        int ux = (int) (x - ui.getLeft()), uy = (int) (y - ui.getTop());
        if (hole == null || !hole.contains(ux, uy) || !activePageVisible()) return ui;
        for (Rect r : overlays) if (r.contains(ux, uy)) return ui;
        return pages;
    }

    private boolean send(View v, MotionEvent ev) {
        MotionEvent e = MotionEvent.obtain(ev);
        e.offsetLocation(getScrollX() - v.getLeft(), getScrollY() - v.getTop());
        boolean r = v.dispatchTouchEvent(e);
        e.recycle();
        return r;
    }

    @Override public boolean dispatchTouchEvent(MotionEvent ev) {
        if (custom != null || ui == null) return super.dispatchTouchEvent(ev);
        int a = ev.getActionMasked();
        if (a == MotionEvent.ACTION_DOWN) target = pick(ev.getX(), ev.getY());
        View t = target != null ? target : ui;
        boolean r = send(t, ev);
        if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) target = null;
        return r;
    }

    /** Mouse wheel, trackpad and hover (Chromebooks, tablets with a mouse): by where the pointer is. */
    @Override public boolean dispatchGenericMotionEvent(MotionEvent ev) {
        if (custom != null || ui == null || !ev.isFromSource(android.view.InputDevice.SOURCE_CLASS_POINTER)) return super.dispatchGenericMotionEvent(ev);
        View t = pick(ev.getX(), ev.getY());
        MotionEvent e = MotionEvent.obtain(ev);
        e.offsetLocation(getScrollX() - t.getLeft(), getScrollY() - t.getTop());
        boolean r = t.dispatchGenericMotionEvent(e);
        e.recycle();
        return r;
    }
}
