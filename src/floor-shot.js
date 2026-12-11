import { snapdom } from '@zumer/snapdom';

export async function downloadFloorImage(row, index) {
    const blob = await snapdom.toBlob(row, {
        type: 'png',
        scale: 2,
        filter: element => !element.classList?.contains('wpt-floor-actions'),
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '楼层-' + index + '.png';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}
