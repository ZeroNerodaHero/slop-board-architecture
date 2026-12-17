export function imageLoads(file: File): Promise<void> {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(src)
      resolve()
    }
    img.onerror = () => {
      URL.revokeObjectURL(src)
      reject(new Error('image'))
    }
    img.src = src
  })
}
