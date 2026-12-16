import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Copy the centre of each saved frame at native resolution for side-by-side review.
export async function composeTriptych(page, dir, output, names, width, height) {
  const images = await Promise.all(names.map(name => readFile(path.join(dir, name + '.png'), 'base64')));
  const png = await page.evaluate(async ({ images, width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width * images.length;
    canvas.height = height;
    const context = canvas.getContext('2d');
    for (const [i, src] of images.entries()) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + src;
      await image.decode();
      if (image.width < width || image.height < height) throw new Error('Capture smaller than requested crop');
      context.drawImage(image, (image.width - width) / 2, (image.height - height) / 2,
        width, height, i * width, 0, width, height);
    }
    return canvas.toDataURL().split(',')[1];
  }, { images, width, height });
  await writeFile(path.join(dir, output + '.png'), Buffer.from(png, 'base64'));
}
