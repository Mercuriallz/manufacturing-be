import { Global, Module } from '@nestjs/common';
import { ClockService } from './clock.service';
import { HolidayCalendarService } from './holiday-calendar.service';

@Global()
@Module({
  providers: [ClockService, HolidayCalendarService],
  exports: [ClockService, HolidayCalendarService],
})
export class TimeModule {}
