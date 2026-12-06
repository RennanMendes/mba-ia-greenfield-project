import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_FILENAME_LENGTH, MAX_TITLE_LENGTH } from '../video.constants';

export class InitUploadDto {
  /** Original file name, including extension (mp4, mov, mkv or webm). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_FILENAME_LENGTH)
  filename: string;

  /** Declared MIME type, e.g. `video/mp4`. */
  @IsString()
  @IsNotEmpty()
  mime_type: string;

  /** Declared file size in bytes (max 10 GiB, checked by the service). */
  @IsInt()
  @Min(1)
  size_bytes: number;

  /** Optional title (max 100); defaults to the file name without extension. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TITLE_LENGTH)
  title?: string;
}
