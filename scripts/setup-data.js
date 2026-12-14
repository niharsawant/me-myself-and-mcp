import { constants } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { fileNames } from '../src/schemas.js'
import { localDataDirectory } from '../src/data.js'

export const exampleDirectory = new URL('../examples/data/', import.meta.url)

export async function setupData(directory = localDataDirectory, report = console.log) {
  await mkdir(directory, { recursive: true })
  for (const filename of Object.values(fileNames)) {
    try {
      await copyFile(new URL(filename, exampleDirectory), new URL(filename, directory), constants.COPYFILE_EXCL)
      report(`Copied fictional example ${filename}`)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      report(`Skipped existing ${filename}`)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await setupData()
  } catch (error) {
    console.error(`Could not initialize local data (${error.code ?? 'unknown error'}). Check data/ permissions and retry.`)
    process.exitCode = 1
  }
}
