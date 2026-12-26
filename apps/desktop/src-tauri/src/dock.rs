//! 窓を画面の下の端に付ける位置の計算（AC-14-20）。

use tauri::{AppHandle, PhysicalPosition, PhysicalSize, WebviewWindow};

/// 作業領域（タスクバーを除いた部分）の下の端に付ける、窓の左上の位置。
/// 左右は `tray_center_x` に合わせ、はみ出すときは端に寄せる。分からなければ右下。
pub fn bottom_position(
    area_position: PhysicalPosition<i32>,
    area_size: PhysicalSize<u32>,
    window: PhysicalSize<u32>,
    tray_center_x: Option<i32>,
) -> PhysicalPosition<i32> {
    let left = area_position.x;
    let top = area_position.y;
    // 窓のほうが大きいときは、左上をそろえる
    let right_most = (left + area_size.width as i32 - window.width as i32).max(left);
    let bottom_most = (top + area_size.height as i32 - window.height as i32).max(top);
    let x = tray_center_x.map_or(right_most, |center| {
        (center - window.width as i32 / 2).clamp(left, right_most)
    });
    PhysicalPosition::new(x, bottom_most)
}

/// 窓を、アイコンのある画面の下の端に付ける。画面が分からなければ false。
pub fn move_to_bottom(app: &AppHandle, window: &WebviewWindow, tray_id: &str) -> bool {
    let tray = app
        .tray_by_id(tray_id)
        .and_then(|tray| tray.rect().ok().flatten())
        .map(|rect| {
            // Windows のアイコンの位置は、はじめから物理ピクセルで届く
            let position = rect.position.to_physical::<f64>(1.0);
            let size = rect.size.to_physical::<f64>(1.0);
            (
                position.x + size.width / 2.0,
                position.y + size.height / 2.0,
            )
        });
    let tray_monitor = tray.and_then(|(x, y)| window.monitor_from_point(x, y).ok().flatten());
    // アイコンの位置がどの画面にも入らないときは、その位置を使わない
    let tray_center_x = tray_monitor
        .as_ref()
        .and(tray)
        .map(|(x, _)| x.round() as i32);
    let Some(monitor) = tray_monitor.or_else(|| window.primary_monitor().ok().flatten()) else {
        return false;
    };
    let Ok(size) = window.outer_size() else {
        return false;
    };
    let area = monitor.work_area();
    window
        .set_position(bottom_position(
            area.position,
            area.size,
            size,
            tray_center_x,
        ))
        .is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    const WINDOW: PhysicalSize<u32> = PhysicalSize::new(420, 640);

    fn at(area: (i32, i32, u32, u32), tray: Option<i32>) -> (i32, i32) {
        let position = bottom_position(
            PhysicalPosition::new(area.0, area.1),
            PhysicalSize::new(area.2, area.3),
            WINDOW,
            tray,
        );
        (position.x, position.y)
    }

    #[test]
    fn ac_14_20_窓の下の端がタスクバーのすぐ上に付き左右はアイコンに合わせる() {
        // 1920x1080 で、下に 48px のタスクバー
        assert_eq!(at((0, 0, 1920, 1032), Some(1500)), (1290, 392));
    }

    #[test]
    fn ac_14_20_はみ出すときは端に寄せアイコンの位置が分からなければ右下に出す() {
        assert_eq!(at((0, 0, 1920, 1032), Some(1900)), (1500, 392));
        assert_eq!(at((0, 0, 1920, 1032), Some(10)), (0, 392));
        assert_eq!(at((0, 0, 1920, 1032), None), (1500, 392));
    }

    #[test]
    fn ac_14_20_左や上にある別の画面でもその画面の下の端に付く() {
        assert_eq!(at((-1920, -200, 1920, 1032), Some(-300)), (-510, 192));
    }

    #[test]
    fn ac_14_20_窓より低い画面では上の端をはみ出さない() {
        assert_eq!(at((0, 0, 1366, 600), None), (946, 0));
    }
}
